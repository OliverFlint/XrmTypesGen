import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { describeError, diffSnapshots, escapeDisplayText, formatLocation, parseSnapshot } from '../core';
import type { Snapshot, SnapshotDiffReport } from '../core';

export const snapshotDiffHelp = `Usage: xrmtypesgen snapshot diff <before.json> <after.json> [options]

Compare two local Dataverse metadata snapshots captured with the same selector.
Comparing different environments includes a diagnostic in the report.
This command does not contact Dataverse or write any files.

  --json                Print the versioned JSON report instead of text
  --fail-on-breaking    Exit 3 if any change is potentially breaking, after printing the report
  -h, --help            Show help

Exit codes: 0 for a completed comparison, 1 for a comparison error, 2 for invalid usage,
            3 for a potentially breaking result with --fail-on-breaking, 130 if cancelled.
`;

const options = {
  json: { type: 'boolean' },
  'fail-on-breaking': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

function usage(message: string): number {
  process.stderr.write(`${message} Run xrmtypesgen snapshot diff --help for usage.\n`);
  return 2;
}

function isScalar(value: unknown): value is string | number | boolean | null {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

async function loadSnapshot(path: string, side: 'before' | 'after', signal: AbortSignal): Promise<Snapshot> {
  const displayPath = escapeDisplayText(JSON.stringify(path));
  let source: string;
  try {
    source = await readFile(path, { encoding: 'utf8', signal });
  } catch (error) {
    throw new Error(`Could not read ${side} snapshot ${displayPath}: ${describeError(error)}`);
  }
  signal.throwIfAborted();
  try {
    return parseSnapshot(source);
  } catch (error) {
    throw new Error(`Could not parse ${side} snapshot ${displayPath}: ${describeError(error)}`);
  }
}

function formatReport(report: SnapshotDiffReport): string {
  const lines = report.changes.map(change => {
    const location = formatLocation(change.location);
    const { before, after } = change;
    const values = isScalar(before) && isScalar(after)
      ? ` ${escapeDisplayText(JSON.stringify(before))} → ${escapeDisplayText(JSON.stringify(after))}.`
      : '';
    return `[${change.impact}] ${location}: ${escapeDisplayText(change.message)}${values}`;
  });
  if (!lines.length) lines.push('No changes.');
  for (const diagnostic of report.diagnostics) lines.push(`Diagnostic: ${escapeDisplayText(diagnostic)}`);
  const { potentiallyBreaking, additive, informational } = report.summary;
  lines.push(`Summary: ${potentiallyBreaking} potentially breaking, ${additive} additive, ${informational} informational.`);
  return lines.join('\n');
}

export async function runSnapshotDiff(args: string[], signal: AbortSignal): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch {
    return usage('Invalid options.');
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(snapshotDiffHelp);
    return 0;
  }
  if (positionals.length !== 2 || positionals.some(path => path.length === 0)) {
    return usage('Provide exactly two snapshot paths: <before.json> <after.json>.');
  }

  const before = await loadSnapshot(positionals[0], 'before', signal);
  const after = await loadSnapshot(positionals[1], 'after', signal);
  let report: SnapshotDiffReport;
  try {
    report = diffSnapshots(before, after);
  } catch (error) {
    throw new Error(describeError(error));
  }
  signal.throwIfAborted();
  process.stdout.write(`${values.json ? escapeDisplayText(JSON.stringify(report)) : formatReport(report)}\n`);
  return values['fail-on-breaking'] && report.summary.potentiallyBreaking > 0 ? 3 : 0;
}
