import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parseSnapshot } from '../core';
import type { SnapshotDiffReport } from '../core';

const cli = join(__dirname, 'index.js');
const fixture = join(__dirname, '../../test/fixtures/forms.snapshot.json');
const before = 'before file.json';
const after = 'after file.json';

async function workspace(context: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'xrmtypesgen-snapshot-diff-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function command(root: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.ifError(result.error);
  return result;
}

function diff(root: string, ...args: string[]) {
  return command(root, 'snapshot', 'diff', before, after, ...args);
}

test('root and snapshot diff help explain the commands; invalid usage exits 2', async context => {
  const root = await workspace(context);
  const help = command(root, '--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /generate/);
  assert.match(help.stdout, /snapshot diff/);
  const diffHelp = command(root, 'snapshot', 'diff', '-h');
  assert.equal(diffHelp.status, 0, diffHelp.stderr);
  assert.match(diffHelp.stdout, /<before\.json> <after\.json>/);
  assert.match(diffHelp.stdout, /--json/);
  assert.match(diffHelp.stdout, /--fail-on-breaking/);
  for (const args of [[], ['--json'], [before], [before, after, 'extra'], [before, after, '--unknown']]) {
    const invalid = command(root, 'snapshot', 'diff', ...args);
    assert.equal(invalid.status, 2, invalid.stderr);
    assert.equal(invalid.stdout, '');
    assert.match(invalid.stderr, /snapshot diff --help/);
  }
  const invalidSubcommand = command(root, 'snapshot', 'unknown');
  assert.equal(invalidSubcommand.status, 2, invalidSubcommand.stderr);
  assert.match(invalidSubcommand.stderr, /snapshot diff --help/);
  assert.deepEqual(await readdir(root), []);
});

test('snapshot diff reports read and parse failures by input and reports scope differences as diagnostics', async context => {
  const root = await workspace(context);
  const valid = await readFile(fixture, 'utf8');
  function checkError(message: RegExp) {
    const result = diff(root, '--json');
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
  checkError(/read before snapshot "before file\.json"/);
  await writeFile(join(root, before), 'not JSON');
  checkError(/parse before snapshot "before file\.json".*not valid JSON/);
  await writeFile(join(root, before), valid);
  checkError(/read after snapshot "after file\.json"/);
  await writeFile(join(root, after), '{"version":1}');
  checkError(/parse after snapshot "after file\.json".*Invalid metadata/);
  const differentScope = parseSnapshot(valid);
  differentScope.source.selection = { kind: 'all' };
  await writeFile(join(root, after), JSON.stringify(differentScope));
  const result = diff(root, '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout) as SnapshotDiffReport;
  assert.ok(report.diagnostics.some(message => /capture scopes/i.test(message)));
});

test('snapshot diff includes cross-environment diagnostics in text and JSON reports', async context => {
  const root = await workspace(context);
  const valid = await readFile(fixture, 'utf8');
  const other = parseSnapshot(valid);
  other.source.environment = 'https://other.crm.dynamics.com';
  await Promise.all([
    writeFile(join(root, before), valid),
    writeFile(join(root, after), JSON.stringify(other)),
  ]);
  const json = diff(root, '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(json.stderr, '');
  const report = JSON.parse(json.stdout) as SnapshotDiffReport;
  assert.equal(report.diagnostics.length, 1);
  assert.match(report.diagnostics[0], /different environments/);
  const text = diff(root);
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stderr, '');
  assert.ok(text.stdout.includes(`Diagnostic: ${report.diagnostics[0]}`));
});

test('snapshot diff reports no changes after reordering and does not modify files', async context => {
  const root = await workspace(context);
  const original = await readFile(fixture, 'utf8');
  const reordered = parseSnapshot(original);
  reordered.forms.reverse();
  reordered.tables[0].attributes.reverse();
  const reorderedInput = JSON.stringify(reordered);
  const inputs = [[before, original], [after, reorderedInput]];
  await Promise.all(inputs.map(([path, data]) => writeFile(join(root, path), data)));
  const timestamps = await Promise.all(inputs.map(async ([path]) => (await stat(join(root, path))).mtimeMs));

  const text = diff(root, '--fail-on-breaking');
  assert.equal(text.status, 0, text.stderr);
  assert.equal(text.stderr, '');
  assert.match(text.stdout, /No changes\./);
  const json = diff(root, '--json', '--fail-on-breaking');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(json.stderr, '');
  assert.deepEqual(JSON.parse(json.stdout), {
    version: 1,
    changes: [],
    diagnostics: [],
    summary: { potentiallyBreaking: 0, additive: 0, informational: 0 },
  });
  assert.deepEqual((await readdir(root)).sort(), [after, before]);
  for (const [index, [path, data]] of inputs.entries()) {
    assert.equal(await readFile(join(root, path), 'utf8'), data);
    assert.equal((await stat(join(root, path))).mtimeMs, timestamps[index]);
  }
});

test('snapshot diff prints the full report before exiting 3 for potentially breaking changes', async context => {
  const root = await workspace(context);
  const original = parseSnapshot(await readFile(fixture, 'utf8'));
  const control = original.forms[0].tabs[0].sections[0].controls[0];
  control.name = 'control.["0"]\u001b[31m\n\u009b\u202e';
  const changed = structuredClone(original);
  original.forms[0].name = 'Before name';
  changed.forms[0].name = 'After name';
  changed.forms[0].tabs[0].sections[0].controls = [];
  changed.forms.pop();
  await Promise.all([
    writeFile(join(root, before), JSON.stringify(original)),
    writeFile(join(root, after), JSON.stringify(changed)),
  ]);

  const json = diff(root, '--json');
  const gatedJson = diff(root, '--json', '--fail-on-breaking');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(gatedJson.status, 3, gatedJson.stderr);
  assert.equal(gatedJson.stderr, '');
  assert.equal(gatedJson.stdout, json.stdout);
  assert.doesNotMatch(json.stdout, /[\u001b\u009b\u202e]/u);
  const report = JSON.parse(json.stdout) as SnapshotDiffReport;
  assert.ok(report.summary.potentiallyBreaking > 0);
  assert.ok(report.changes.some(change => change.location.includes(control.name)));

  const text = diff(root, '--fail-on-breaking');
  assert.equal(text.status, 3, text.stderr);
  assert.equal(text.stderr, '');
  assert.match(text.stdout, /\[potentially-breaking\] \$\[/);
  assert.ok(text.stdout.includes('["control.[\\"0\\"]\\u001b[31m\\n\\u009b\\u202e"]'));
  assert.match(text.stdout, /"Before name" → "After name"/);
  assert.doesNotMatch(text.stdout, /[\u001b\u009b\u202e]/u);
});
