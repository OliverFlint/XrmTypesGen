import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, parseGenerationConfig } from '../../../src/core';
import type { GenerationConfig } from '../../../src/core';
import { loadConfigText, readScope, saveConfigText, withScope } from '../src/config';

test('readScope maps a solution config to a solution scope', () => {
  assert.deepEqual(readScope({ solution: 'Core' }), { kind: 'solution', names: ['Core'], webApi: false, formFilter: {} });
});

test('readScope maps an entities config to a table scope and defaults webApi to false', () => {
  assert.deepEqual(readScope({ entities: ['account', 'contact'] }), {
    kind: 'entities', names: ['account', 'contact'], webApi: false, formFilter: {},
  });
  assert.deepEqual(readScope({ entities: ['account'] }), { kind: 'entities', names: ['account'], webApi: false, formFilter: {} });
  assert.deepEqual(readScope({ entities: ['account'], webApi: true }), {
    kind: 'entities', names: ['account'], webApi: true, formFilter: {},
  });
});

test('readScope maps an all config to the all scope instead of erroring', () => {
  assert.deepEqual(readScope({ all: true }), { kind: 'all', names: [], webApi: false, formFilter: {} });
  assert.deepEqual(readScope({ all: true, entities: ['account'] }), {
    kind: 'entities', names: ['account'], webApi: false, formFilter: {},
  });
});

test('readScope maps form type, state, and name filters into a normalized formFilter', () => {
  assert.deepEqual(readScope({ entities: ['account'], formTypes: ['main'], formStates: ['active'], formNames: ['Sales*'] }), {
    kind: 'entities', names: ['account'], webApi: false,
    formFilter: { types: ['main'], states: ['active'], names: ['Sales*'] },
  });
  assert.deepEqual(readScope({ all: true, formTypes: ['quickcreate', 'main', 'main'], webApi: true }), {
    kind: 'all', names: [], webApi: true, formFilter: { types: ['main', 'quickcreate'] },
  });
});

test('readScope rejects a config without a selector', () => {
  assert.throws(() => readScope({ url: 'https://example.crm.dynamics.com' }), ConfigError);
  assert.throws(() => readScope({ all: false }), ConfigError);
});

test('withScope sets the selector and removes the other selector keys', () => {
  const base: GenerationConfig = { solution: 'Core', entities: ['account'], all: true, out: 'types' };
  assert.deepEqual(withScope(base, { kind: 'solution', names: ['Sales'], webApi: false, formFilter: {} }), {
    out: 'types', solution: 'Sales', webApi: false,
  });
  assert.deepEqual(withScope(base, { kind: 'entities', names: ['contact', 'account'], webApi: false, formFilter: {} }), {
    out: 'types', entities: ['contact', 'account'], webApi: false,
  });
  assert.deepEqual(withScope(base, { kind: 'all', names: [], webApi: false, formFilter: {} }), {
    out: 'types', all: true, webApi: false,
  });
  assert.deepEqual(base, { solution: 'Core', entities: ['account'], all: true, out: 'types' });
});

test('withScope writes and clears the form filter fields', () => {
  assert.deepEqual(withScope({ out: 'types' }, {
    kind: 'entities', names: ['account'], webApi: false,
    formFilter: { types: ['main'], states: ['active'], names: ['Sales*'] },
  }), {
    out: 'types', entities: ['account'], webApi: false,
    formTypes: ['main'], formStates: ['active'], formNames: ['Sales*'],
  });
  assert.deepEqual(withScope(
    { out: 'types', formTypes: ['main'], formStates: ['active'], formNames: ['x'] },
    { kind: 'entities', names: ['account'], webApi: false, formFilter: {} },
  ), { out: 'types', entities: ['account'], webApi: false });
  assert.deepEqual(withScope(
    { out: 'types', formTypes: ['main'], formStates: ['active'], formNames: ['x'] },
    { kind: 'entities', names: ['account'], webApi: false, formFilter: { types: ['quickcreate'] } },
  ), { out: 'types', entities: ['account'], webApi: false, formTypes: ['quickcreate'] });
});

test('withScope sets webApi from the scope', () => {
  assert.equal(withScope({ solution: 'Core' }, { kind: 'solution', names: ['Core'], webApi: true, formFilter: {} }).webApi, true);
  assert.equal(withScope({ solution: 'Core' }, { kind: 'solution', names: ['Core'], webApi: false, formFilter: {} }).webApi, false);
});

test('withScope preserves connection and output fields without mutating the base', () => {
  const base: GenerationConfig = {
    url: 'https://test.crm.dynamics.com',
    tenant: 'tenant-id',
    clientId: 'client-id',
    auth: 'azure-cli',
    solution: 'Core',
    out: 'types',
    snapshotIn: 'before.json',
    snapshotOut: 'after.json',
    check: true,
  };
  const copy = structuredClone(base);
  const result = withScope(base, { kind: 'entities', names: ['account'], webApi: true, formFilter: {} });
  assert.deepEqual(result, {
    url: 'https://test.crm.dynamics.com',
    tenant: 'tenant-id',
    clientId: 'client-id',
    auth: 'azure-cli',
    entities: ['account'],
    out: 'types',
    snapshotIn: 'before.json',
    snapshotOut: 'after.json',
    check: true,
    webApi: true,
  });
  assert.notEqual(result, base);
  assert.deepEqual(base, copy);
});

test('withScope with an undefined base returns only the selector and webApi', () => {
  assert.deepEqual(withScope(undefined, { kind: 'entities', names: ['account'], webApi: true, formFilter: {} }), {
    entities: ['account'], webApi: true,
  });
  assert.deepEqual(withScope(undefined, { kind: 'solution', names: ['Core'], webApi: false, formFilter: {} }), {
    solution: 'Core', webApi: false,
  });
});

test('loadConfigText surfaces ConfigError for invalid text', () => {
  assert.throws(() => loadConfigText('{ not json', 'config.json'), ConfigError);
  assert.throws(() => loadConfigText('[]', 'config.json'), ConfigError);
  assert.throws(() => loadConfigText('{"secret":"value"}', 'config.json'), ConfigError);
  assert.throws(() => loadConfigText('{"prune":true}', 'config.json'), ConfigError);
  assert.throws(() => loadConfigText('{"unknown":true}', 'config.json'), ConfigError);
});

test('loadConfigText parses valid configuration text', () => {
  assert.deepEqual(loadConfigText('{"solution":"Core","webApi":true}', 'config.json'), {
    solution: 'Core', webApi: true,
  });
});

test('loadConfigText keeps a $schema reference for round-tripping', () => {
  assert.deepEqual(
    loadConfigText('{"$schema":"./xrmtypesgen.config.schema.json","solution":"Core"}', 'config.json'),
    { $schema: './xrmtypesgen.config.schema.json', solution: 'Core' },
  );
});

test('saveConfigText round-trips a config through parseGenerationConfig', () => {
  const config: GenerationConfig = {
    url: 'https://test.crm.dynamics.com',
    tenant: 'tenant-id',
    clientId: 'client-id',
    auth: 'client-secret',
    entities: ['account', 'contact'],
    out: 'types',
    snapshotIn: 'before.json',
    snapshotOut: 'after.json',
    check: false,
    webApi: true,
  };
  const text = saveConfigText(config);
  assert.equal(typeof text, 'string');
  assert.deepEqual(parseGenerationConfig(text, 'round-trip'), config);
});

test('saveConfigText round-trips a config with a form filter', () => {
  const config: GenerationConfig = {
    entities: ['account'],
    formTypes: ['main'],
    formStates: ['active'],
    formNames: ['Sales*'],
    webApi: true,
  };
  assert.deepEqual(parseGenerationConfig(saveConfigText(config), 'round-trip'), config);
});
