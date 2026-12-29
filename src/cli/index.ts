#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { link, lstat, open, readFile, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeFormFilter, normalizeMetadata, parseSnapshot, planDeclarations, serializeSnapshot } from '../core';
import type { FormFilter, FormKind, FormState, Selection, Snapshot, Source } from '../core';
import { ConfigError, mergeOptions, resolveConfig } from './config';
import { environmentOrigin, loadDataverse } from './dataverse';
import { applyOutput } from './output';
import { runSnapshotDiff, snapshotDiffHelp } from './snapshot-diff';

const rootHelp = `Usage: xrmtypesgen <command> [options]

Commands
  generate [options]                        Generate Dataverse TypeScript declarations
  snapshot diff <before.json> <after.json>  Compare two local metadata snapshots

Run xrmtypesgen generate --help or xrmtypesgen snapshot diff --help for details.

  -h, --help       Show help
  -V, --version    Show version
`;

const generateHelp = `Usage: xrmtypesgen generate [options]

Generate TypeScript declarations for Dataverse Main and Quick Create forms.

Live source
  --url <url>             Dataverse environment URL
  --tenant <id|domain>    Microsoft Entra tenant ID or verified domain
  --client-id <id>        Microsoft Entra application (client) ID
  --auth <mode>           azure-cli, device-code (default), or client-secret
                           azure-cli uses the account from az login
                           XRM_CLIENT_SECRET supplies the client secret
  --solution <name>       Select forms in a solution by unique name
  --entities <names>      Select forms by comma-separated table logical names
  --all                   Explicitly select all supported forms

Form filters
  --form-type <kind>      main, quickcreate, or all (repeatable; comma-separated)
  --form-state <state>    active, inactive, or all (repeatable; comma-separated)
  --form-name <glob>      Case-insensitive whole-name glob (repeatable);
                          * any sequence, ? one character, backslash escapes
  Filter kinds are ANDed and repeatable values are ORed. Use --form-type all,
  --form-state all, or --form-name '*' to clear that filter. Quote globs so the
  shell does not expand them.

Offline source
  --snapshot-in <file>    Replay a snapshot without contacting Dataverse

Output
  --out <directory>       Declarations directory (default: types)
  --snapshot-out <file>   Also save a live metadata snapshot to a new file
  --check                 Exit 3 when existing output would change
  --web-api               Generate opt-in typed Xrm.WebApi interfaces
  --prune                 Delete stale declarations owned by this selection
  -h, --help              Show help
  -V, --version           Show version

Configuration
  --config <file>         Read options from a JSON config file
                          xrmtypesgen.config.json in the working directory is
                          discovered automatically; CLI options override the config.

Examples
  xrmtypesgen generate --entities contact --form-type main
  xrmtypesgen generate --all --form-state active --form-name 'Sales*'
  xrmtypesgen generate --solution Core --form-type main,quickcreate --form-name 'Account*'
  xrmtypesgen generate --all --form-type all --form-name '*'
`;

const optionDefinitions = {
  url: { type: 'string' },
  tenant: { type: 'string' },
  'client-id': { type: 'string' },
  auth: { type: 'string' },
  solution: { type: 'string' },
  entities: { type: 'string' },
  all: { type: 'boolean' },
  out: { type: 'string' },
  'snapshot-in': { type: 'string' },
  'snapshot-out': { type: 'string' },
  check: { type: 'boolean' },
  'web-api': { type: 'boolean' },
  prune: { type: 'boolean' },
  'form-type': { type: 'string', multiple: true },
  'form-state': { type: 'string', multiple: true },
  'form-name': { type: 'string', multiple: true },
  config: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

class UsageError extends Error {}

function required(value: string | undefined, option: string): string {
  if (!value?.trim()) throw new UsageError(`${option} requires a nonempty value.`);
  return value.trim();
}

function parseOptions(args: string[]) {
  try {
    return parseArgs({ args, options: optionDefinitions, allowPositionals: false }).values;
  } catch {
    throw new UsageError('Invalid options. Run xrmtypesgen generate --help for usage.');
  }
}

function selected(values: ReturnType<typeof parseOptions>): Selection {
  const selectors = [values.solution !== undefined, values.entities !== undefined, values.all === true];
  if (selectors.filter(Boolean).length !== 1) {
    throw new UsageError('Choose exactly one of --solution, --entities or --all.');
  }
  if (values.solution !== undefined) {
    const name = required(values.solution, '--solution');
    if (!/^[a-z][a-z0-9_]*$/iu.test(name)) throw new UsageError('Provide a Dataverse solution unique name.');
    return { kind: 'solution', name };
  }
  if (values.entities !== undefined) {
    const names = [...new Set(required(values.entities, '--entities').split(',').map(value => value.trim().toLowerCase()))].sort();
    if (names.some(name => !/^[a-z][a-z0-9_]*$/u.test(name))) {
      throw new UsageError('Provide comma-separated Dataverse table logical names.');
    }
    return { kind: 'entities', names };
  }
  return { kind: 'all' };
}

type GenerateValues = ReturnType<typeof parseOptions>;

// Flatten repeatable, comma-separated CLI values into trimmed, nonempty entries.
function filterEntries(value: string | boolean | string[] | undefined): string[] {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return entries.flatMap(entry => entry.split(',')).map(entry => entry.trim()).filter(entry => entry !== '');
}

function formFilterFrom(values: GenerateValues): FormFilter | undefined {
  const types = filterEntries(values['form-type']);
  const states = filterEntries(values['form-state']);
  const names = filterEntries(values['form-name']);
  for (const type of types) {
    if (!['main', 'quickcreate', 'all'].includes(type.toLowerCase())) {
      throw new UsageError('--form-type accepts main, quickcreate or all.');
    }
  }
  for (const state of states) {
    if (!['active', 'inactive', 'all'].includes(state.toLowerCase())) {
      throw new UsageError('--form-state accepts active, inactive or all.');
    }
  }
  // The "all" kind/state value and the "*" name glob clear that filter.
  const clearTypes = types.length === 0 || types.some(type => type.toLowerCase() === 'all');
  const clearStates = states.length === 0 || states.some(state => state.toLowerCase() === 'all');
  const clearNames = names.length === 0 || names.some(name => name === '*');
  return normalizeFormFilter({
    types: clearTypes ? undefined : types as FormKind[],
    states: clearStates ? undefined : states as FormState[],
    names: clearNames ? undefined : names,
  });
}

const guidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu;
const domainPattern = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/iu;

function liveConfig(values: ReturnType<typeof parseOptions>) {
  let environment: string;
  try {
    environment = environmentOrigin(required(values.url, '--url'));
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError('Provide a valid HTTPS Dataverse environment URL without credentials, port, path, query or fragment.');
  }
  const formFilter = formFilterFrom(values);
  const source: Source = { environment, selection: selected(values), ...(formFilter ? { formFilter } : {}) };
  const mode = values.auth ?? 'device-code';
  const tenant = values.tenant === undefined ? undefined : required(values.tenant, '--tenant');
  if (tenant && !guidPattern.test(tenant) && !domainPattern.test(tenant)) {
    throw new UsageError('Provide a Microsoft Entra tenant ID or verified domain.');
  }
  if (mode === 'azure-cli') {
    if (values['client-id'] !== undefined) throw new UsageError('--auth azure-cli uses the Azure CLI account. Omit --client-id.');
    return { source, credentials: { tenant, mode } as const };
  }
  if (mode !== 'device-code' && mode !== 'client-secret') {
    throw new UsageError('Choose azure-cli, device-code or client-secret authentication.');
  }
  if (!tenant) throw new UsageError('--tenant requires a nonempty value.');
  const clientId = required(values['client-id'], '--client-id');
  if (!guidPattern.test(clientId)) throw new UsageError('Provide a Microsoft Entra application (client) ID.');
  if (mode === 'device-code') {
    if (!process.stdin.isTTY || !process.stderr.isTTY) {
      throw new UsageError('Device-code authentication requires an interactive terminal. Use --auth client-secret in CI.');
    }
    return { source, credentials: { tenant, clientId, mode } as const };
  }
  const secret = process.env.XRM_CLIENT_SECRET;
  if (!secret) throw new UsageError('Set XRM_CLIENT_SECRET in the environment for client-secret authentication.');
  return { source, credentials: { tenant, clientId, mode, secret } as const };
}

async function saveSnapshot(path: string, snapshot: Snapshot): Promise<void> {
  const temporary = join(dirname(path), `.xrmtypesgen-snapshot-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(serializeSnapshot(snapshot));
    } finally {
      await file.close();
    }
    await link(temporary, path);
  } finally {
    await unlink(temporary);
  }
}

async function checkSnapshotDestination(path: string): Promise<void> {
  try {
    await lstat(path);
    throw new Error(`Snapshot destination already exists: ${path}. Choose a new file.`);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  if (!(await stat(dirname(path))).isDirectory()) {
    throw new Error('Choose a snapshot destination in an existing directory.');
  }
}

async function run(args: string[], signal: AbortSignal): Promise<number> {
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    process.stdout.write(rootHelp);
    return 0;
  }
  if (args.length === 1 && ['--version', '-V'].includes(args[0])) {
    const packageInfo = require('../../package.json') as { version: string };
    process.stdout.write(`${packageInfo.version}\n`);
    return 0;
  }
  if (args[0] === 'snapshot') {
    if (args.length === 2 && ['--help', '-h'].includes(args[1])) {
      process.stdout.write(snapshotDiffHelp);
      return 0;
    }
    if (args[1] === 'diff') return runSnapshotDiff(args.slice(2), signal);
    throw new UsageError('Expected xrmtypesgen snapshot diff. Run xrmtypesgen snapshot diff --help for usage.');
  }
  if (args[0] !== 'generate') throw new UsageError('Expected generate or snapshot diff. Run xrmtypesgen --help for usage.');
  const values = parseOptions(args.slice(1));
  if (values.help) {
    process.stdout.write(generateHelp);
    return 0;
  }
  let effective: ReturnType<typeof parseOptions> = values;
  try {
    const resolvedConfig = await resolveConfig(values.config, process.cwd());
    if (resolvedConfig) {
      effective = mergeOptions(values, resolvedConfig.config, resolvedConfig.baseDir) as ReturnType<typeof parseOptions>;
    }
  } catch (error) {
    if (error instanceof ConfigError) throw new UsageError(error.message);
    throw error;
  }
  if (effective.check && (effective.prune || effective['snapshot-out'] !== undefined)) {
    throw new UsageError('--check cannot be combined with --prune or --snapshot-out.');
  }
  const snapshotOut = effective['snapshot-out'] === undefined
    ? undefined
    : resolve(required(effective['snapshot-out'], '--snapshot-out'));
  const output = effective.out === undefined ? 'types' : required(effective.out, '--out');
  const report = (message: string) => process.stderr.write(`${message}\n`);
  let snapshot: Snapshot;
  if (effective['snapshot-in'] !== undefined) {
    const liveOptions = [effective.url, effective.tenant, effective['client-id'], effective.auth, effective.solution, effective.entities, effective.all, effective['form-type'], effective['form-state'], effective['form-name']];
    if (liveOptions.some(value => value !== undefined) || snapshotOut) {
      throw new UsageError('--snapshot-in cannot be combined with live options or --snapshot-out.');
    }
    snapshot = parseSnapshot(await readFile(required(effective['snapshot-in'], '--snapshot-in'), 'utf8'));
  } else {
    const { source, credentials } = liveConfig(effective);
    if (snapshotOut) await checkSnapshotDestination(snapshotOut);
    const { forms, attributes, quickViews, stages } = await loadDataverse(source, credentials, signal, report, effective['web-api']);
    snapshot = normalizeMetadata(source, forms, attributes, quickViews, stages);
  }

  const plan = planDeclarations(snapshot, { webApi: effective['web-api'] });
  if (!snapshot.forms.length && !effective['web-api']) {
    throw new UsageError('This snapshot contains table schemas only. Use --web-api to generate types.');
  }
  for (const diagnostic of plan.diagnostics) report(diagnostic);
  signal.throwIfAborted();
  const result = await applyOutput(output, plan.files, snapshot.source, { check: !!effective.check, prune: !!effective.prune });
  signal.throwIfAborted();
  if (snapshotOut) {
    try {
      await saveSnapshot(snapshotOut, snapshot);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Unknown error.';
      throw new Error(`Declaration output completed, but saving the snapshot failed: ${detail}`);
    }
  }

  if (effective.check && result.drift.length) {
    for (const message of result.drift) report(message);
    return 3;
  }
  for (const path of result.stale) report(`Stale declaration: ${path}`);
  const supplemental = plan.files.length - snapshot.forms.length;
  report(`${snapshot.forms.length} form declarations${supplemental ? `, ${supplemental} shared ${supplemental === 1 ? 'file' : 'files'}` : ''}, ${result.changed.length} files changed${snapshotOut ? ', snapshot saved' : ''}.`);
  return 0;
}

const cancelled = new AbortController();
const cancel = () => cancelled.abort();
process.once('SIGINT', cancel);
void run(process.argv.slice(2), cancelled.signal)
  .then(code => { process.exitCode = code; })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unexpected failure.';
    process.stderr.write(`${cancelled.signal.aborted ? 'Cancelled.' : message}\n`);
    process.exitCode = cancelled.signal.aborted ? 130 : error instanceof UsageError ? 2 : 1;
  })
  .finally(() => { process.off('SIGINT', cancel); });
