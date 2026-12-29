import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ConfigError, configFileName, discoverConfig, mergeOptions, resolveConfig } from './config';
import type { GenerationConfig } from './config';

async function workspace(context: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'xrmtypesgen-config-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function writeConfig(root: string, value: unknown, name = configFileName) {
  const file = join(root, name);
  await writeFile(file, JSON.stringify(value));
  return file;
}

test('mergeOptions prefers CLI values over config and falls back to config over defaults', () => {
  const baseDir = resolve('project');
  const config: GenerationConfig = {
    url: 'https://config.example.crm.dynamics.com',
    tenant: 'config-tenant',
    clientId: 'config-client-id',
    auth: 'device-code',
    out: 'config/types',
    check: false,
    webApi: false,
    all: false,
  };

  const cliWins = mergeOptions({
    url: 'https://cli.example.crm.dynamics.com',
    tenant: 'cli-tenant',
    'client-id': 'cli-client-id',
    auth: 'azure-cli',
    out: 'cli/types',
    check: true,
    'web-api': true,
    all: true,
  }, config, baseDir);
  assert.equal(cliWins.url, 'https://cli.example.crm.dynamics.com');
  assert.equal(cliWins.tenant, 'cli-tenant');
  assert.equal(cliWins['client-id'], 'cli-client-id');
  assert.equal(cliWins.auth, 'azure-cli');
  assert.equal(cliWins.out, 'cli/types');
  assert.equal(cliWins.check, true);
  assert.equal(cliWins['web-api'], true);
  assert.equal(cliWins.all, true);

  const fromConfig = mergeOptions({}, config, baseDir);
  assert.equal(fromConfig.url, 'https://config.example.crm.dynamics.com');
  assert.equal(fromConfig.tenant, 'config-tenant');
  assert.equal(fromConfig['client-id'], 'config-client-id');
  assert.equal(fromConfig.auth, 'device-code');
  assert.equal(fromConfig.out, resolve(baseDir, 'config/types'));
  assert.equal(fromConfig.check, false);
  assert.equal(fromConfig['web-api'], false);
  assert.equal(fromConfig.all, false);

  const defaults = mergeOptions({}, {}, baseDir);
  assert.equal(defaults.out, undefined);
  assert.equal(defaults.check, undefined);
  assert.equal(defaults['web-api'], undefined);
  assert.equal(defaults.all, undefined);

  const explicitFalse = mergeOptions({ check: false }, { check: true }, baseDir);
  assert.equal(explicitFalse.check, false);
});

test('a CLI selector drops every config selector', () => {
  const baseDir = resolve('project');

  const withEntities = mergeOptions({ entities: 'contact' }, {
    solution: 'Core', entities: ['account'], all: true,
  }, baseDir);
  assert.equal(withEntities.entities, 'contact');
  assert.equal(withEntities.solution, undefined);
  assert.equal(withEntities.all, undefined);

  const withSolution = mergeOptions({ solution: 'Sales' }, {
    solution: 'Core', entities: ['account'], all: true,
  }, baseDir);
  assert.equal(withSolution.solution, 'Sales');
  assert.equal(withSolution.entities, undefined);
  assert.equal(withSolution.all, undefined);

  const withAll = mergeOptions({ all: true }, {
    solution: 'Core', entities: ['account'], all: false,
  }, baseDir);
  assert.equal(withAll.all, true);
  assert.equal(withAll.solution, undefined);
  assert.equal(withAll.entities, undefined);

  const configOnly = mergeOptions({}, { solution: 'Core' }, baseDir);
  assert.equal(configOnly.solution, 'Core');
  const configEntities = mergeOptions({}, { entities: ['account', 'contact'] }, baseDir);
  assert.equal(String(configEntities.entities).split(',').sort().join(','), 'account,contact');
});

test('config relative paths resolve against the config file directory', async context => {
  const root = await workspace(context);
  const nested = join(root, 'configs');
  await mkdir(nested);
  const configPath = join(nested, configFileName);
  await writeFile(configPath, JSON.stringify({
    out: 'gen/types',
    snapshotIn: 'snapshot/forms.json',
    snapshotOut: 'snapshot/next.json',
  }));

  const resolved = await resolveConfig(configPath, root);
  assert.ok(resolved);
  assert.equal(resolved.baseDir, nested);

  const merged = mergeOptions({}, resolved.config, resolved.baseDir);
  assert.equal(merged.out, resolve(resolved.baseDir, 'gen/types'));
  assert.equal(merged['snapshot-in'], resolve(resolved.baseDir, 'snapshot/forms.json'));
  assert.equal(merged['snapshot-out'], resolve(resolved.baseDir, 'snapshot/next.json'));
});

test('unknown config properties are rejected with an actionable error', async context => {
  const root = await workspace(context);
  const configPath = await writeConfig(root, { url: 'https://example.crm.dynamics.com', typo: 'value' });
  await assert.rejects(resolveConfig(configPath, root), error => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /typo/u);
    return true;
  });
});

test('wrongly typed config properties are rejected', async context => {
  const root = await workspace(context);
  const configPath = join(root, configFileName);
  const invalid: unknown[] = [
    { all: 'yes' },
    { check: 1 },
    { webApi: 'true' },
    { url: 42 },
    { solution: true },
    { entities: 'account' },
    { entities: [] },
    { entities: ['account', 7] },
    { $schema: 1 },
  ];
  for (const value of invalid) {
    await writeConfig(root, value);
    await assert.rejects(resolveConfig(configPath, root), ConfigError, `expected ${JSON.stringify(value)} to be rejected`);
  }
});

test('credential-bearing config keys are rejected', async context => {
  const root = await workspace(context);
  const configPath = join(root, configFileName);
  for (const value of [{ clientSecret: 'shh' }, { password: 'shh' }]) {
    await writeConfig(root, value);
    await assert.rejects(resolveConfig(configPath, root), ConfigError, `expected ${JSON.stringify(value)} to be rejected`);
  }
});

test('prune is an explicit CLI action and cannot be stored in config', async context => {
  const root = await workspace(context);
  const configPath = await writeConfig(root, { prune: true });
  await assert.rejects(resolveConfig(configPath, root), ConfigError);
});

test('auth is restricted to the supported modes', async context => {
  const root = await workspace(context);
  const configPath = join(root, configFileName);

  for (const auth of ['azure-cli', 'device-code', 'client-secret'] as const) {
    await writeConfig(root, { auth });
    const resolved = await resolveConfig(configPath, root);
    assert.ok(resolved);
    assert.equal(resolved.config.auth, auth);
  }

  await writeConfig(root, { auth: 'password' });
  await assert.rejects(resolveConfig(configPath, root), ConfigError);
});

test('a JSON Schema reference is accepted and preserved', async context => {
  const root = await workspace(context);
  const configPath = await writeConfig(root, {
    $schema: './xrmtypesgen.config.schema.json',
    solution: 'Core',
  });
  const resolved = await resolveConfig(configPath, root);
  assert.ok(resolved);
  assert.deepEqual(resolved.config, { $schema: './xrmtypesgen.config.schema.json', solution: 'Core' });
});

test('discoverConfig and resolveConfig locate or ignore config files', async context => {
  const root = await workspace(context);
  const empty = join(root, 'empty');
  await mkdir(empty);
  assert.equal(discoverConfig(empty), undefined);
  assert.equal(await resolveConfig(undefined, empty), undefined);

  const configPath = await writeConfig(root, { url: 'https://example.crm.dynamics.com', out: 'types' });
  assert.equal(discoverConfig(root), configPath);

  const discovered = await resolveConfig(undefined, root);
  assert.ok(discovered);
  assert.equal(discovered.config.url, 'https://example.crm.dynamics.com');
  assert.equal(discovered.baseDir, root);
  assert.match(discovered.source, /xrmtypesgen\.config\.json$/u);

  const explicit = await resolveConfig(configPath, root);
  assert.ok(explicit);
  assert.equal(explicit.config.out, 'types');
  assert.equal(explicit.baseDir, root);

  await assert.rejects(resolveConfig(join(root, 'missing.json'), root), ConfigError);
});

test('form filter config values are validated and normalized', async context => {
  const root = await workspace(context);
  const configPath = join(root, configFileName);
  await writeConfig(root, {
    formTypes: ['QUICKCREATE', 'main', 'main'],
    formStates: ['ACTIVE'],
    formNames: ['Sales*', 'sales*', 'Account'],
  });
  const resolved = await resolveConfig(configPath, root);
  assert.ok(resolved);
  assert.deepEqual(resolved.config.formTypes, ['main', 'quickcreate']);
  assert.deepEqual(resolved.config.formStates, ['active']);
  assert.deepEqual(resolved.config.formNames, ['Account', 'Sales*']);

  // Empty arrays normalize away so they never reach a snapshot.
  await writeConfig(root, { formTypes: [], formStates: [], formNames: [] });
  const emptyFilters = await resolveConfig(configPath, root);
  assert.ok(emptyFilters);
  assert.equal(emptyFilters.config.formTypes, undefined);
  assert.equal(emptyFilters.config.formStates, undefined);
  assert.equal(emptyFilters.config.formNames, undefined);

  for (const value of [
    { formTypes: ['bogus'] },
    { formStates: ['paused'] },
    { formNames: [''] },
    { formNames: 'Sales*' },
    { formTypes: 'main' },
    { formStates: [7] },
  ]) {
    await writeConfig(root, value);
    await assert.rejects(resolveConfig(configPath, root), ConfigError, `expected ${JSON.stringify(value)} to be rejected`);
  }
});

test('an explicit CLI form filter replaces only the matching config filter', () => {
  const baseDir = resolve('project');
  const config: GenerationConfig = {
    formTypes: ['main'],
    formStates: ['active'],
    formNames: ['Sales*'],
  };

  const fromConfig = mergeOptions({}, config, baseDir);
  assert.deepEqual(fromConfig['form-type'], ['main']);
  assert.deepEqual(fromConfig['form-state'], ['active']);
  assert.deepEqual(fromConfig['form-name'], ['Sales*']);

  const cliWins = mergeOptions({ 'form-type': ['quickcreate'] }, config, baseDir);
  assert.deepEqual(cliWins['form-type'], ['quickcreate']);
  assert.deepEqual(cliWins['form-state'], ['active']);
  assert.deepEqual(cliWins['form-name'], ['Sales*']);

  // The unrestricted '*' override still replaces (and later clears) the config names.
  const clear = mergeOptions({ 'form-name': ['*'] }, config, baseDir);
  assert.deepEqual(clear['form-name'], ['*']);
  assert.deepEqual(clear['form-type'], ['main']);
});
