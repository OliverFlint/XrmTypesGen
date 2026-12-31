import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { normalizeMetadata, parseSnapshot, planDeclarations, serializeSnapshot } from '../../../src/core';
import { declarationArchive } from '../src/archive';
import { tokenizeDeclaration } from '../src/declaration-highlight';
import { saveDeclarationsToFolder } from '../src/folder-export';
import { outputLabels } from '../src/output-labels';
import { buildCliCommand, collectMetadata, loadLookupOptions, parseSelection } from '../src/host';
import type { Host } from '../src/host';
import { comparisonView, compareSnapshots, displayText, locationPath, parseSnapshotText } from '../src/snapshot-compare';

const connection = { id: 'host-test', url: 'https://test.crm.dynamics.com/', name: 'Sandbox', environment: 'Dev' };
const selection = { kind: 'entities', names: ['account'] } as const;
const form = (id: string) => ({ formid: id, type: 2, objecttypecode: 'account', formjson: '{"Tabs":{"$values":[]}}' });
const formId = (value: unknown) => (value as { formid: string }).formid;
function quickViewForm(id: string, quickViewId: string, name: string) {
  const control = {
    Id: 'quickview',
    ClassId: '69af7dca-2e3b-4ee7-9201-0da731dd2413',
    Parameters: { $values: [{ Name: 'QuickForms', Value: `&lt;QuickFormId&gt;{${quickViewId}}&lt;/QuickFormId&gt;` }] },
  };
  const formjson = JSON.stringify({
    Tabs: {
      $values: [{
        Columns: {
          $values: [{
            Sections: {
              $values: [{ Rows: { $values: [{ Cells: { $values: [{ Control: control }] } }] } }],
            },
          }],
        },
      }],
    },
  });
  return { formid: id, type: 2, name, objecttypecode: 'account', formjson };
}
const cookie = '<cookie page="1"><formid last="one" /></cookie>';
const continuation = `<cookie pagenumber="2" pagingcookie="${encodeURIComponent(encodeURIComponent(cookie))}" />`;
const signal = () => new AbortController().signal;
const progress = () => {};
const tableMetadata: Host['tableMetadata'] = async table => ({ ObjectTypeCode: table === 'contact' ? 2 : 1 });

test('labels form and shared TypeScript files for the preview', () => {
  assert.deepEqual(outputLabels('Xrm/Forms/contact/main/Contact.d.ts'), {
    name: 'Contact.d.ts', table: 'contact', type: 'Main',
  });
  assert.deepEqual(outputLabels('Xrm/Forms/contact/quickcreate/ContactQuickCreate.d.ts'), {
    name: 'ContactQuickCreate.d.ts', table: 'contact', type: 'Quick create',
  });
  assert.deepEqual(outputLabels('Xrm/Choices.ts'), { name: 'Choices.ts', table: '—', type: 'Choice constants' });
  assert.deepEqual(outputLabels('Xrm/WebApi.d.ts'), { name: 'WebApi.d.ts', table: '—', type: 'Web API' });
  assert.deepEqual(outputLabels('Xrm/WebApiQuery.ts'), { name: 'WebApiQuery.ts', table: '—', type: 'Web API' });
});

test('declaration highlighting preserves source and treats markup and comment markers in names as text', () => {
  const literal = JSON.stringify('name" <tag> // label');
  const source = `// Generated\ndeclare namespace Xrm { type Form = { get(name: ${literal}): string }; }\n`;
  const tokens = tokenizeDeclaration(source);
  assert.equal(tokens.map(token => token.text).join(''), source);
  assert.deepEqual(tokens.filter(token => token.kind === 'comment').map(token => token.text), ['// Generated']);
  assert.deepEqual(tokens.filter(token => token.kind === 'string').map(token => token.text), [literal]);
  assert(tokens.some(token => token.kind === 'keyword' && token.text === 'declare'));
  assert(tokens.some(token => token.kind === 'type' && token.text === 'Xrm'));
});

test('copies a portable CLI command for the current solution or table scope', () => {
  const prefix = 'xrmtypesgen generate --url https://test.crm.dynamics.com --auth azure-cli';
  assert.equal(buildCliCommand(connection.url, parseSelection('solution', 'MySolution')),
    `${prefix} --solution "MySolution" --out types`);
  assert.equal(buildCliCommand(connection.url, parseSelection('entities', 'contact, account')),
    `${prefix} --entities "account,contact" --out types`);
  assert.throws(() => buildCliCommand('https://test&more.example.com', selection), /cannot be used/);
});

test('folder export preserves selected declaration paths and checks conflicts before writing', async () => {
  const files = ['Account', 'Information'].map(name => ({
    path: `Xrm/Forms/account/main/${name}.d.ts`, content: `// ${name}`, symbol: name, formId: name,
  }));
  const written = new Map<string, string>();
  const directories: string[] = [];
  const fs = {
    exists: async (path: string) => written.has(path),
    createDirectory: async (path: string) => { directories.push(path); },
    writeText: async (path: string, content: string) => { written.set(path, content); },
  };
  await saveDeclarationsToFolder(fs, 'C:\\types\\', [files[1]], () => {});
  assert.deepEqual([...written], [['C:\\types\\Xrm\\Forms\\account\\main\\Information.d.ts', '// Information']]);
  assert.deepEqual(directories, ['C:\\types\\Xrm\\Forms\\account\\main']);
  await assert.rejects(saveDeclarationsToFolder(fs, 'C:\\types', files, () => {}), /already exists/);
  assert.equal(written.size, 1);
  await assert.rejects(saveDeclarationsToFolder(fs, '/types', [{ ...files[0], path: 'Xrm/Forms/../main/Account.d.ts' }], () => {}), /Invalid/);
});

test('loads paged solution options and table display names with logical-name fallbacks', async () => {
  const requests: string[] = [];
  const host = {
    query: async (xml: string) => {
      requests.push(xml);
      return { value: requests.length === 1
        ? Array.from({ length: 250 }, (_, index) => ({ uniquename: `solution_${index}` }))
        : [{ uniquename: 'my_solution', friendlyname: 'My Solution' }] };
    },
    tables: async () => ({ value: [
      { LogicalName: 'contact', DisplayName: { UserLocalizedLabel: { Label: 'Contact' } } },
      { LogicalName: 'custom_licence' },
    ] }),
  };
  const solutions = await loadLookupOptions('solution', host, signal());
  assert.equal(requests.length, 2);
  assert.match(requests[1], /page="2"/);
  assert.equal(solutions.length, 251);
  assert.deepEqual(solutions[0], { name: 'my_solution', label: 'My Solution' });
  assert.deepEqual(await loadLookupOptions('entities', host, signal()), [
    { name: 'contact', label: 'Contact' },
    { name: 'custom_licence', label: 'custom_licence' },
  ]);
});

test('validates and canonicalizes table selections', () => {
  assert.deepEqual(parseSelection('entities', 'contact, account, ACCOUNT'), { kind: 'entities', names: ['account', 'contact'] });
  assert.throws(() => parseSelection('solution', 'first,second'), /one solution/);
  assert.throws(() => parseSelection('entities', 'contact,<anything>'), /valid Dataverse/);
});

test('filters account and custom forms with numeric codes from the assigned environment', async () => {
  const lookups: string[] = [];
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata: async table => {
      lookups.push(table);
      return { ObjectTypeCode: table === 'account' ? 1 : 10472 };
    },
    query: async fetchXml => {
      assert.match(fetchXml, /attribute="objecttypecode" operator="in"><value>1<\/value><value>10472<\/value>/);
      return { value: [form('one'), { ...form('two'), objecttypecode: 10472 }] };
    },
    attributes: async () => ({ value: [] }),
  };
  const result = await collectMetadata(host, connection, parseSelection('entities', 'account, sample_custom'), signal(), progress);
  assert.deepEqual(lookups, ['account', 'sample_custom']);
  assert.deepEqual(result.forms, [form('one'), { ...form('two'), objecttypecode: 'sample_custom' }]);
  assert.deepEqual(Object.keys(result.attributes), ['account', 'sample_custom']);
});

test('passes the FetchXML continuation and collects columns and choice options', async () => {
  const requests: string[] = [];
  const tables: string[] = [];
  const choices: string[][] = [];
  const stage = { primaryentitytypecode: 'account', clientdata: '{"Steps":[{"Field":{"AttributeName":"name"}}]}' };
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async fetchXml => {
      requests.push(fetchXml);
      return requests.length === 1 ? {
        value: [form('one')],
        '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': continuation,
      } : { value: [form('two')] };
    },
    attributes: async table => {
      tables.push(table);
      return { value: [
        { LogicalName: 'name', AttributeType: 'String' },
        { LogicalName: 'industrycode', AttributeType: 'Picklist' },
      ] };
    },
    choiceOptions: async (table, column, metadataType) => {
      choices.push([table, column, metadataType]);
      return { Options: [{ Value: 1 }] };
    },
    processStages: async code => {
      assert.equal(code, 1);
      return { value: [{ primaryentitytypecode: code, clientdata: stage.clientdata }] };
    },
  };
  const result = await collectMetadata(host, connection, { ...selection, names: ['account'] }, signal(), progress);
  assert.match(requests[0], /attribute="objecttypecode"/);
  assert.match(requests[1], /page="2" paging-cookie="&lt;cookie page=&quot;1&quot;&gt;/);
  assert.deepEqual(result.forms, [form('one'), form('two')]);
  assert.deepEqual(tables, ['account']);
  assert.deepEqual(choices, [['account', 'industrycode', 'PicklistAttributeMetadata']]);
  assert.deepEqual(result.stages, [stage]);
  assert.deepEqual(result.attributes.account[1], {
    LogicalName: 'industrycode', AttributeType: 'Picklist', OptionSet: { Options: [{ Value: 1 }] },
  });
  assert.equal(result.source.environment, 'https://test.crm.dynamics.com');
});

test('refuses an incomplete page and does not load column metadata', async () => {
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async () => ({ value: [], '@Microsoft.Dynamics.CRM.morerecords': true }),
    attributes: async () => { throw new Error('Unexpected attributes request'); },
  };
  await assert.rejects(collectMetadata(host, connection, { ...selection, names: ['account'] }, signal(), progress), /continuation/);
});

test('captures selected table schemas for Web API output when no forms match', async () => {
  const columns = [{ LogicalName: 'name', AttributeType: 'String', IsValidForRead: true }];
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async () => ({ value: [] }),
    attributes: async table => {
      assert.equal(table, 'account');
      return { value: columns };
    },
  };
  const result = await collectMetadata(host, connection, parseSelection('entities', 'account'), signal(), progress, true);
  const snapshot = normalizeMetadata(result.source, result.forms, result.attributes);
  assert.deepEqual(snapshot.forms, []);
  assert.deepEqual(planDeclarations(snapshot, { webApi: true }).files.map(file => file.path), ['Xrm/WebApi.d.ts', 'Xrm/WebApiQuery.ts']);
});

test('uses simple paging when the host omits FetchXML annotations', async () => {
  const requests: string[] = [];
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async fetchXml => {
      requests.push(fetchXml);
      return { value: requests.length === 1 ? Array.from({ length: 250 }, (_, index) => form(String(index))) : [form('251')] };
    },
    attributes: async () => ({ value: [] }),
  };
  const result = await collectMetadata(host, connection, { ...selection, names: ['account'] }, signal(), progress);
  assert.equal(result.forms.length, 251);
  assert.match(requests[1], /page="2">/);
});

test('selects forms belonging to the resolved solution', async () => {
  const solutionId = '11111111-1111-1111-1111-111111111111';
  const requests: string[] = [];
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async fetchXml => {
      requests.push(fetchXml);
      return { value: requests.length === 1 ? [{ solutionid: solutionId }] : [form('one')] };
    },
    attributes: async () => ({ value: [] }),
  };
  await collectMetadata(host, connection, parseSelection('solution', 'BasicForms'), signal(), progress);
  assert.match(requests[0], /attribute="uniquename" operator="eq" value="BasicForms"/);
  assert.match(requests[1], /name="solutioncomponent" from="objectid" to="formid" link-type="exists"/);
  assert.match(requests[1], new RegExp(`attribute="solutionid" operator="eq" value="${solutionId}"`));
});

test('matches the CLI snapshot fixture and archives the same declarations', async () => {
  const fixture = parseSnapshot(readFileSync('../../test/fixtures/forms.snapshot.json', 'utf8'));
  const assigned = { ...connection, url: fixture.source.environment };
  const rows = fixture.forms.map(item => ({
    formid: item.id,
    type: item.kind === 'main' ? 2 : 7,
    name: item.name,
    objecttypecode: item.table,
    formjson: JSON.stringify({ Tabs: { $values: item.tabs.map(tab => ({
      Name: tab.name,
      Columns: { $values: [{ Sections: { $values: tab.sections.map(section => ({
        Name: section.name,
        Rows: { $values: [{ Cells: { $values: section.controls.map(control => ({
          Control: { Id: control.name, DataFieldName: control.attribute, ClassId: control.classId },
        })) } }] },
      })) } }] },
    })) } }),
  }));
  const host: Host = {
    tableMetadata,
    getConnection: async () => assigned,
    query: async () => ({ value: rows }),
    attributes: async table => ({
      value: fixture.tables.find(item => item.name === table)!.attributes
        .map(attribute => ({ LogicalName: attribute.name, AttributeType: attribute.kind })),
    }),
  };
  const result = await collectMetadata(host, assigned, parseSelection('entities', 'contact'), signal(), progress);
  const captured = normalizeMetadata(result.source, result.forms, result.attributes);
  assert.equal(serializeSnapshot(captured), serializeSnapshot(fixture));
  const exported = planDeclarations(parseSnapshot(serializeSnapshot(captured)));
  const expected = planDeclarations(fixture);
  assert.deepEqual(exported, expected);
  const contents = unzipSync(declarationArchive(exported.files));
  assert.deepEqual(Object.keys(contents), expected.files.map(file => file.path));
  for (const file of expected.files) assert.equal(strFromU8(contents[file.path]), file.content);
});

test('discards in-flight results when the assigned connection changes', async () => {
  let current = connection;
  const host: Host = {
    tableMetadata,
    getConnection: async () => current,
    query: async () => {
      current = { ...current, id: 'other' };
      return { value: [form('one')] };
    },
    attributes: async () => { throw new Error('Unexpected attributes request'); },
  };
  await assert.rejects(collectMetadata(host, connection, { ...selection, names: ['account'] }, signal(), progress), /connection changed/);
});

test('cancels without waiting for the pending host operation to settle', async () => {
  const controller = new AbortController();
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async () => {
      controller.abort();
      return new Promise(() => {});
    },
    attributes: async () => { throw new Error('Unexpected attributes request'); },
  };
  await assert.rejects(collectMetadata(host, connection, { ...selection, names: ['account'] }, controller.signal, progress), { name: 'AbortError' });
});

test('retries a throttled form query according to the host retry header', async () => {
  let calls = 0;
  const host: Host = {
    tableMetadata,
    getConnection: async () => connection,
    query: async () => {
      if (++calls === 1) throw { response: { status: 429, headers: { 'retry-after': '0' } } };
      return { value: [form('one')] };
    },
    attributes: async () => ({ value: [] }),
  };
  const result = await collectMetadata(host, connection, { ...selection, names: ['account'] }, signal(), progress);
  assert.equal(result.forms.length, 1);
  assert.equal(calls, 2);
});

test('compares two snapshots offline and renders view rows with impacts and locations', () => {
  const before = parseSnapshot(readFileSync('../../test/fixtures/snapshot-diff-before.json', 'utf8'));
  const after = parseSnapshot(readFileSync('../../test/fixtures/snapshot-diff-after.json', 'utf8'));
  const report = compareSnapshots(before, after);
  assert.equal(report.version, 1);
  assert.ok(report.summary.potentiallyBreaking > 0);
  assert.ok(report.summary.additive > 0);

  const view = comparisonView(report);
  assert.equal(view.changes.length, report.changes.length);
  assert.deepEqual(view.summary, report.summary);
  for (const change of view.changes) {
    assert.ok(change.location.startsWith('$['));
    assert.ok(['potentially-breaking', 'additive', 'informational'].includes(change.impact));
    assert.ok(change.message.length > 0);
  }
  assert.deepEqual(comparisonView(compareSnapshots(before, before)), {
    changes: [], diagnostics: [], summary: { potentiallyBreaking: 0, additive: 0, informational: 0 },
  });
});

test('reports which snapshot failed to parse and surfaces scope differences as diagnostics', () => {
  assert.throws(() => parseSnapshotText('not JSON', 'baseline'), /baseline snapshot could not be read/);
  const before = parseSnapshot(readFileSync('../../test/fixtures/snapshot-diff-before.json', 'utf8'));
  const after = structuredClone(before);
  after.source.selection = { kind: 'all' };
  const report = compareSnapshots(before, after);
  assert.ok(report.diagnostics.some(message => /capture scopes/i.test(message)));
  assert.equal(report.summary.potentiallyBreaking, 0);
});

test('escapes control and formatting characters so captured metadata cannot alter the display', () => {
  const name = 'name\u001b[31m\n\u202e';
  assert.equal(displayText(name), 'name\\u001b[31m\\u000a\\u202e');
  assert.equal(locationPath(['tables', 'contact', 'attributes', name]), '$["tables"]["contact"]["attributes"]["name\\u001b[31m\\n\\u202e"]');
  const before = parseSnapshot(readFileSync('../../test/fixtures/snapshot-diff-before.json', 'utf8'));
  const changed = structuredClone(before);
  changed.forms[0].name = name;
  const view = comparisonView(compareSnapshots(before, changed));
  assert.ok(view.changes.length > 0);
  for (const change of view.changes) {
    assert.doesNotMatch(`${change.location}${change.message}${change.before ?? ''}${change.after ?? ''}`, /[\u001b\u202e]/u);
  }
});

test('parses the explicit All selection without names', () => {
  assert.deepEqual(parseSelection('all', ''), { kind: 'all' });
  assert.deepEqual(parseSelection('all', 'ignored'), { kind: 'all' });
});

test('builds a CLI command for the All scope and safely quotes name patterns', () => {
  const prefix = 'xrmtypesgen generate --url https://test.crm.dynamics.com --auth azure-cli';
  assert.equal(buildCliCommand(connection.url, parseSelection('all', '')),
    `${prefix} --all --out types`);
  assert.equal(buildCliCommand(connection.url, { kind: 'all' },
    { types: ['main'], states: ['active'], names: ['Sales*', "O'Brien?"] }),
  `${prefix} --all --form-type main --form-state active --form-name 'O'\\''Brien?' --form-name 'Sales*' --out types`);
  assert.equal(buildCliCommand(connection.url, parseSelection('entities', 'account'), { names: ['plain'] }),
    `${prefix} --entities "account" --form-name plain --out types`);
});

test('discovers tables and maps numeric form codes in the All scope', async () => {
  let queried = 0;
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata,
    query: async fetchXml => {
      queried += 1;
      assert.doesNotMatch(fetchXml, /attribute="objecttypecode" operator="in"/);
      return { value: [{ formid: 'one', type: 2, name: 'Account Main', objecttypecode: 1, formactivationstate: 1, formjson: '{"Tabs":{"$values":[]}}' }] };
    },
    tables: async () => ({ value: [
      { LogicalName: 'account', ObjectTypeCode: 1 },
      { LogicalName: 'contact', ObjectTypeCode: 2 },
    ] }),
    attributes: async table => { assert.equal(table, 'account'); return { value: [] }; },
  };
  const result = await collectMetadata(host, connection, parseSelection('all', ''), signal(), progress);
  assert.equal(queried, 1);
  assert.deepEqual(result.forms, [
    { formid: 'one', type: 2, name: 'Account Main', objecttypecode: 'account', formactivationstate: 1, formjson: '{"Tabs":{"$values":[]}}' },
  ]);
  assert.deepEqual(Object.keys(result.attributes), ['account']);
});

test('reads every environment table for the All scope with Web API output', async () => {
  const read: string[] = [];
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata,
    query: async () => ({ value: [] }),
    tables: async () => ({ value: [
      { LogicalName: 'contact', ObjectTypeCode: 2 },
      { LogicalName: 'account', ObjectTypeCode: 1 },
    ] }),
    attributes: async table => {
      read.push(table);
      return { value: [{ LogicalName: 'name', AttributeType: 'String', IsValidForRead: true }] };
    },
  };
  const result = await collectMetadata(host, connection, parseSelection('all', ''), signal(), progress, true);
  assert.deepEqual(result.forms, []);
  assert.deepEqual(read, ['account', 'contact']);
  assert.deepEqual(Object.keys(result.attributes), ['account', 'contact']);
  assert.match(result.diagnostics.join(' '), /Web API/);
});

test('applies the form type and activation state filters', async () => {
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata,
    query: async fetchXml => {
      assert.match(fetchXml, /attribute="formactivationstate" operator="in"><value>1<\/value>/);
      return { value: [
        { formid: 'a', type: 2, name: 'Main', objecttypecode: 'account', formactivationstate: 1, formjson: '{"Tabs":{"$values":[]}}' },
        { formid: 'b', type: 7, name: 'Quick', objecttypecode: 'account', formactivationstate: 1, formjson: '{"Tabs":{"$values":[]}}' },
        { formid: 'c', type: 2, name: 'Inactive', objecttypecode: 'account', formactivationstate: 0, formjson: '{"Tabs":{"$values":[]}}' },
      ] };
    },
    attributes: async () => ({ value: [] }),
  };
  const result = await collectMetadata(host, connection, parseSelection('entities', 'account'), signal(), progress, false, {
    types: ['main'], states: ['active'],
  });
  assert.deepEqual(result.forms.map(form => formId(form)), ['a']);
});

test('applies name globs before collecting referenced quick views without filtering them', async () => {
  const salesQuickView = '11111111-1111-1111-1111-111111111111';
  const serviceQuickView = '22222222-2222-2222-2222-222222222222';
  const quickViewQueries: string[] = [];
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata,
    query: async fetchXml => {
      if (/attribute="type" operator="eq" value="6"/.test(fetchXml)) {
        quickViewQueries.push(fetchXml);
        return { value: [{ formid: salesQuickView, formjson: '{"Tabs":{"$values":[]}}' }] };
      }
      return { value: [
        quickViewForm('a', salesQuickView, 'Sales Form'),
        quickViewForm('b', serviceQuickView, 'Service Form'),
      ] };
    },
    attributes: async () => ({ value: [] }),
  };
  const result = await collectMetadata(host, connection, parseSelection('entities', 'account'), signal(), progress, false, { names: ['sales*'] });
  assert.deepEqual(result.forms.map(form => formId(form)), ['a']);
  assert.equal(quickViewQueries.length, 1);
  assert.match(quickViewQueries[0], new RegExp(salesQuickView));
  assert.doesNotMatch(quickViewQueries[0], new RegExp(serviceQuickView));
  assert.equal(result.quickViews.length, 1);
});

test('errors with guidance when a form filter matches nothing but warns with Web API', async () => {
  const host: Host = {
    getConnection: async () => connection,
    tableMetadata,
    query: async () => ({ value: [] }),
    attributes: async () => ({ value: [{ LogicalName: 'name', AttributeType: 'String', IsValidForRead: true }] }),
  };
  await assert.rejects(
    collectMetadata(host, connection, parseSelection('entities', 'account'), signal(), progress, false, { types: ['quickcreate'] }),
    /form filter matched no/,
  );
  const result = await collectMetadata(host, connection, parseSelection('entities', 'account'), signal(), progress, true, { types: ['quickcreate'] });
  assert.equal(result.forms.length, 0);
  assert.match(result.diagnostics.join(' '), /Web API/);
});
