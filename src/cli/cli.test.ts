import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Dataverse, applyFormNameFilter, scopedForms, scopedWebApiTables } from './dataverse';
import { applyOutput } from './output';

const cli = join(__dirname, 'index.js');
const environment = 'https://example.crm.dynamics.com';
const firstId = '11111111-1111-1111-1111-111111111111';
const secondId = '22222222-2222-2222-2222-222222222222';
const oldPath = 'Xrm/Forms/contact/main/Old.d.ts';
const currentPath = 'Xrm/Forms/contact/main/Current.d.ts';

async function workspace(context: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'xrmtypesgen-cli-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function command(root: string, ...options: string[]) {
  return spawnSync(process.execPath, [cli, 'generate', '--snapshot-in', join(root, 'forms.json'), ...options], {
    cwd: root,
    encoding: 'utf8',
    timeout: 15_000,
  });
}

async function fixture(root: string, names: string[], scope = environment) {
  await writeFile(join(root, 'forms.json'), JSON.stringify({
    version: 1,
    source: { environment: scope, selection: { kind: 'entities', names: ['contact'] } },
    tables: [{ name: 'contact', attributes: [] }],
    forms: names.map((name, index) => ({
      id: index === 0 ? firstId : secondId,
      table: 'contact',
      name,
      kind: 'main',
      tabs: [],
    })),
  }));
}

test('Azure CLI mode rejects an app client ID before accessing Azure', async context => {
  const root = await workspace(context);
  const result = spawnSync(process.execPath, [
    cli, 'generate', '--url', environment, '--entities', 'account',
    '--auth', 'azure-cli', '--client-id', firstId,
  ], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Omit --client-id/);
  assert.deepEqual(await readdir(root), []);
});

test('offline check is read-only and an identical generation preserves file timestamps', async context => {
  const root = await workspace(context);
  const file = join(root, 'types', currentPath);
  await fixture(root, ['Current']);
  const preflight = command(root, '--check');
  assert.equal(preflight.status, 3, preflight.stderr);
  assert.match(preflight.stderr, /Missing: Xrm\/Forms\/contact\/main\/Current\.d\.ts/u);
  await assert.rejects(access(join(root, 'types')), { code: 'ENOENT' });

  const generate = command(root);
  assert.equal(generate.status, 0, generate.stderr);
  assert.match(await readFile(file, 'utf8'), /Xrm\.Ext\.Forms\.contact\.main\.Current/u);
  const timestamp = new Date('2020-01-01T00:00:00Z');
  await utimes(file, timestamp, timestamp);
  const again = command(root);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /0 files changed/u);
  assert.equal((await stat(file)).mtimeMs, timestamp.getTime());
  assert.equal(command(root, '--check').status, 0);
});

test('stale declarations require explicit pruning by the same selector', async context => {
  const root = await workspace(context);
  const generated = join(root, 'types');
  await fixture(root, ['Current', 'Old']);
  const initial = command(root);
  assert.equal(initial.status, 0, initial.stderr);
  await writeFile(join(generated, 'handwritten.d.ts'), '// handwritten');
  await fixture(root, ['Current']);
  const rerun = command(root);
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.match(rerun.stderr, /Stale declaration/u);
  await access(join(generated, oldPath));
  assert.equal(command(root, '--check').status, 3);

  await fixture(root, ['Current'], 'https://other.crm.dynamics.com');
  const mismatched = command(root, '--prune');
  assert.equal(mismatched.status, 1, mismatched.stderr);
  assert.match(mismatched.stderr, /different environment or selector/u);
  await access(join(generated, oldPath));
  await fixture(root, ['Current']);
  const pruned = command(root, '--prune');
  assert.equal(pruned.status, 0, pruned.stderr);
  await assert.rejects(access(join(generated, oldPath)), { code: 'ENOENT' });
  assert.equal(await readFile(join(generated, 'handwritten.d.ts'), 'utf8'), '// handwritten');
  assert.equal(command(root, '--check').status, 0);
});

test('offline generation preserves unowned files, edited files, and locked roots', async context => {
  const root = await workspace(context);
  const generated = join(root, 'types');
  const target = join(generated, currentPath);
  await fixture(root, ['Current']);
  const initial = command(root);
  assert.equal(initial.status, 0, initial.stderr);
  await writeFile(target, '// edited');
  const edited = command(root);
  assert.equal(edited.status, 1, edited.stderr);
  assert.match(edited.stderr, /was edited/u);
  assert.equal(await readFile(target, 'utf8'), '// edited');
  const manifest = join(generated, '.xrmtypesgen.json');
  await rm(manifest);
  const unowned = command(root);
  assert.equal(unowned.status, 1, unowned.stderr);
  assert.match(unowned.stderr, /outside generator ownership/u);
  await writeFile(join(generated, '.xrmtypesgen.lock'), 'another process');
  const locked = command(root);
  assert.equal(locked.status, 1, locked.stderr);
  assert.match(locked.stderr, /directory is locked/u);
  assert.equal(await readFile(target, 'utf8'), '// edited');
});

test('offline generation rejects linked directories under the output root', async context => {
  const root = await workspace(context);
  const generated = join(root, 'types');
  const unrelated = join(root, 'unrelated');
  await mkdir(generated);
  await mkdir(unrelated);
  await symlink(unrelated, join(generated, 'Xrm'), process.platform === 'win32' ? 'junction' : 'dir');
  await fixture(root, ['Current']);
  const result = command(root);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Unexpected filesystem entry/u);
  await assert.rejects(access(join(unrelated, 'Forms')), { code: 'ENOENT' });
});

test('operational write failure restores declarations and manifest', async context => {
  const root = await workspace(context);
  const promises = require('node:fs/promises') as typeof import('node:fs/promises');
  const originalRename = promises.rename;
  const scope = { environment, selection: { kind: 'entities' as const, names: ['contact'] } };
  const options = { check: false, prune: false };
  const before = [
    { path: currentPath, formId: firstId, content: '// current old', symbol: 'Current' },
    { path: oldPath, formId: secondId, content: '// old old', symbol: 'Old' },
  ];
  await applyOutput(root, before, scope, options);
  const manifest = await readFile(join(root, '.xrmtypesgen.json'), 'utf8');

  context.mock.method(promises, 'rename', async (from: string, to: string) => {
    if (from.endsWith('.next') && to === join(root, '.xrmtypesgen.json')) throw new Error('forced manifest write failure');
    await originalRename(from, to);
  });
  const after = before.map(file => ({ ...file, content: `${file.content} changed` }));
  await assert.rejects(applyOutput(root, after, scope, options), /forced manifest write failure/u);
  assert.equal(await readFile(join(root, currentPath), 'utf8'), before[0].content);
  assert.equal(await readFile(join(root, oldPath), 'utf8'), before[1].content);
  assert.equal(await readFile(join(root, '.xrmtypesgen.json'), 'utf8'), manifest);
  assert.deepEqual((await readdir(root)).sort(), ['.xrmtypesgen.json', 'Xrm']);
});

test('an interrupted transaction is retained for recovery', async context => {
  const root = await workspace(context);
  const generated = join(root, 'types');
  const journal = join(generated, '.xrmtypesgen-transaction.json');
  await mkdir(generated);
  await writeFile(journal, 'transaction state');
  await fixture(root, ['Current']);
  const result = command(root, '--prune');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /transaction was interrupted/u);
  assert.equal(await readFile(journal, 'utf8'), 'transaction state');
  await assert.rejects(access(join(generated, currentPath)), { code: 'ENOENT' });
});

test('Dataverse collection retries throttling and preserves the next link', async () => {
  const next = `${environment}/api/data/v9.2/systemforms?$skiptoken=opaque%2520token`;
  const replies = [
    new Response(null, { status: 429, headers: { 'Retry-After': '0' } }),
    Response.json({ value: [{ page: 1 }], '@odata.nextLink': next }),
    Response.json({ value: [{ page: 2 }] }),
  ];
  const requested: string[] = [];
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {}, async (url, init) => {
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
    requested.push(String(url));
    return replies.shift()!;
  });
  assert.deepEqual(await client.list('systemforms?$select=formid'), [{ page: 1 }, { page: 2 }]);
  assert.equal(requested[0], requested[1]);
  assert.equal(requested[2], next);
});

test('Dataverse rejects foreign continuation URLs before sending authorization', async () => {
  let requests = 0;
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {}, async () => {
    requests += 1;
    return Response.json({ value: [], '@odata.nextLink': 'https://example.org/api/data/v9.2/systemforms' });
  });
  await assert.rejects(client.list('systemforms'), /outside the configured Web API/u);
  assert.equal(requests, 1);
});

test('Dataverse exposes permissions failures without including response data', async () => {
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {},
    async () => new Response('confidential response body', { status: 403, headers: { req_id: firstId } }));
  await assert.rejects(client.list('systemforms'), {
    message: `Dataverse request failed with HTTP 403 (request ${firstId}). Check the connection and metadata permissions.`,
  });
});

test('solution discovery reads component pages and filters forms by member IDs', async () => {
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {}, async url => {
    const endpoint = new URL(String(url));
    if (endpoint.pathname.endsWith('/solutions')) {
      assert.equal(endpoint.searchParams.get('$filter'), "uniquename eq 'Project'");
      return Response.json({ value: [{ solutionid: firstId }] });
    }
    if (endpoint.pathname.endsWith('/solutioncomponents')) {
      if (endpoint.searchParams.get('$skiptoken')) return Response.json({ value: [{ objectid: secondId }] });
      assert.equal(endpoint.searchParams.get('$filter'), `componenttype eq 60 and _solutionid_value eq ${firstId}`);
      return Response.json({ value: [{ objectid: firstId }], '@odata.nextLink': `${environment}${endpoint.pathname}?$skiptoken=second` });
    }
    assert(endpoint.pathname.endsWith('/systemforms'));
    assert.equal(endpoint.searchParams.get('$filter'), `(type eq 2 or type eq 7) and (formid eq ${firstId} or formid eq ${secondId})`);
    return Response.json({ value: [{ formid: firstId }, { formid: secondId }] });
  });
  const forms = await scopedForms({ environment, selection: { kind: 'solution', name: 'Project' } }, client);
  assert.deepEqual(forms.map(form => form.formid), [firstId, secondId]);
});

test('Web API discovers solution tables from entity components without querying forms', async () => {
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {}, async url => {
    const endpoint = new URL(String(url));
    if (endpoint.pathname.endsWith('/solutioncomponents')) {
      assert.equal(endpoint.searchParams.get('$filter'), `componenttype eq 1 and _solutionid_value eq ${firstId}`);
      return Response.json({ value: [{ objectid: secondId }] });
    }
    assert(endpoint.pathname.endsWith('/EntityDefinitions'));
    assert.equal(endpoint.searchParams.get('$filter'), `MetadataId eq ${secondId}`);
    return Response.json({ value: [{ LogicalName: 'sample_table' }] });
  });
  const names = await scopedWebApiTables({ environment, selection: { kind: 'solution', name: 'Project' } }, client, firstId);
  assert.deepEqual(names, ['sample_table']);
});

test('form filters push form type and activation state into the OData filter', async () => {
  const requests: string[] = [];
  const client = new Dataverse(environment, async () => 'test-token', new AbortController().signal, () => {}, async url => {
    requests.push(String(url));
    return Response.json({ value: [] });
  });
  await scopedForms({
    environment,
    selection: { kind: 'entities', names: ['contact'] },
    formFilter: { types: ['main'], states: ['active'] },
  }, client);
  const filter = new URL(requests[0]).searchParams.get('$filter');
  assert.equal(filter, `(type eq 2) and (formactivationstate eq 1) and (objecttypecode eq 'contact')`);
});

test('form name globs filter returned forms while referenced Quick Views stay unfiltered', () => {
  const forms = [
    { formid: firstId, name: 'Sales Order', type: 2, objecttypecode: 'contact' },
    { formid: secondId, name: 'Support', type: 2, objecttypecode: 'contact' },
  ];
  assert.deepEqual(
    applyFormNameFilter(forms, { names: ['sales*'] }).map(form => form.formid),
    [firstId],
  );
  assert.deepEqual(
    applyFormNameFilter(forms, { types: ['main'] }).map(form => form.formid),
    [firstId, secondId],
  );
});

test('unknown form filter values are rejected before any Dataverse request', async context => {
  const root = await workspace(context);
  const invalidType = spawnSync(process.execPath, [
    cli, 'generate', '--url', environment, '--entities', 'contact', '--form-type', 'bogus',
  ], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(invalidType.status, 2);
  assert.match(invalidType.stderr, /--form-type accepts/);

  const invalidState = spawnSync(process.execPath, [
    cli, 'generate', '--url', environment, '--entities', 'contact', '--form-state', 'paused',
  ], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(invalidState.status, 2);
  assert.match(invalidState.stderr, /--form-state accepts/);
  assert.deepEqual(await readdir(root), []);
});

test('live form filters cannot be combined with --snapshot-in', async context => {
  const root = await workspace(context);
  await fixture(root, ['Current']);
  const result = spawnSync(process.execPath, [
    cli, 'generate', '--snapshot-in', join(root, 'forms.json'), '--form-type', 'main',
  ], { cwd: root, encoding: 'utf8', timeout: 15_000 });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--snapshot-in cannot be combined/);
});

test('narrowing the form filter keeps ownership and only --prune removes stale declarations', async context => {
  const root = await workspace(context);
  const base = { environment, selection: { kind: 'entities' as const, names: ['contact'] } };
  const files = [
    { path: currentPath, formId: firstId, symbol: 'Current', content: '// current' },
    { path: oldPath, formId: secondId, symbol: 'Old', content: '// old' },
  ];
  await applyOutput(root, files, base, { check: false, prune: false });

  // A narrowed filter over the same environment and base selection owns the same output directory,
  // so the dropped form surfaces as a stale declaration rather than a manifest ownership error.
  const filtered = { ...base, formFilter: { names: ['Current'] } };
  const narrowed = [files[0]];
  const kept = await applyOutput(root, narrowed, filtered, { check: false, prune: false });
  assert.deepEqual(kept.stale, [oldPath]);
  assert.equal(await readFile(join(root, oldPath), 'utf8'), '// old');

  const pruned = await applyOutput(root, narrowed, filtered, { check: false, prune: true });
  assert.deepEqual(pruned.stale, []);
  await assert.rejects(access(join(root, oldPath)), { code: 'ENOENT' });
});
