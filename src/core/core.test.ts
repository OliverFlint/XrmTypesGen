import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { normalizeMetadata, parseSnapshot, planDeclarations, serializeSnapshot } from './index';

const fixture = readFileSync(path.resolve('test/fixtures/forms.snapshot.json'), 'utf8');

test('emits strictly typed form and collection lookups that compile with the base Xrm API', () => {
  const snapshot = parseSnapshot(fixture);
  snapshot.forms[0].tabs[0].sections[0].controls.push({
    name: 'custom phone "α"', attribute: 'mobilephone', classId: 'f9a8a302-114e-466a-b582-6771b2ae0d92',
  }, {
    name: 'activities1', attribute: 'activities', classId: '4aa28ab7-9c13-4f57-a73d-ad894d048b5f',
  });
  snapshot.tables[0].attributes.push({ name: 'activities', kind: 'MultiSelectPicklistType' });
  const { files, diagnostics } = planDeclarations(snapshot);
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0], /uses the base control type/);
  assert.deepEqual(files.map(({ path }) => path), [
    'Xrm/Forms/contact/main/Contact.d.ts',
    'Xrm/Forms/contact/quickcreate/ContactQuickCreate.d.ts',
  ]);
  const consumer = `
    type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
    type Expect<T extends true> = T;
    declare const context: Xrm.Events.EventContext;
    declare const runtimeName: string;
    const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
    const base: Xrm.FormContext = form;
    const date = form.getAttribute('birthdate');
    type DateType = Expect<Equal<typeof date, Xrm.Attributes.DateAttribute>>;
    date.setValue(new Date());
    // @ts-expect-error A date attribute excludes string values.
    date.setValue('yesterday');
    form.getAttribute('mobilephone').setValue('123');
    const activities = form.getAttribute('activities');
    type ActivitiesType = Expect<Equal<typeof activities, Xrm.Attributes.MultiSelectOptionSetAttribute>>;
    activities.setValue([1, 2]);
    // @ts-expect-error Multi-select Choices take an array of values.
    activities.setValue(1);
    form.data.attributes.get('activities').setValue([2]);
    const activitiesControl = form.getControl('activities1');
    type ActivitiesControlType = Expect<Equal<typeof activitiesControl, Xrm.Controls.MultiSelectOptionSetControl>>;
    form.ui.controls.get('activities1').getAttribute().setValue([1]);
    form.ui.tabs.get('SUMMARY_TAB').sections.get('CUSTOMER_DETAILS_TAB').controls.get('activities1').getOptions();
    const mobile = form.getControl('mobilephone1');
    type MobileType = Expect<Equal<typeof mobile, Xrm.Controls.StringControl>>;
    mobile.setDisabled(true);
    const grid = form.getControl('subgrid_Entitlement');
    type GridType = Expect<Equal<typeof grid, Xrm.Controls.GridControl>>;
    grid.refresh();
    const custom = form.getControl('custom phone "α"');
    type CustomType = Expect<Equal<typeof custom, Xrm.Controls.Control | null>>;
    // @ts-expect-error Custom control cannot be assumed present or a native string control.
    custom.setDisabled(true);
    form.ui.controls.get('subgrid_Entitlement').refresh();
    form.data.attributes.get('birthdate').setValue(new Date());
    form.ui.tabs.get('SUMMARY_TAB').sections.get('CUSTOMER_DETAILS_TAB').controls.get('parentcustomerid').setDisabled(true);
    form.ui.tabs.get('DETAILS_TAB').sections.get('description').controls.get('subgrid_Entitlement').refresh();
    const byIndex: Xrm.Controls.Control | null = form.getControl(0);
    const byName: Xrm.Controls.Control | null = form.getControl(runtimeName);
    const all: Xrm.Controls.Control[] = form.getControl();
    const sections: Xrm.Controls.Section[] | undefined = form.ui.tabs.get(0)?.sections.get();
    const quick = context.getFormContext() as Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.Form;
    quick.getAttribute('firstname').setValue('Ada');
  `;
  const inputs = new Map(files.map((file) => [path.resolve(file.path), file.content]));
  inputs.set(path.resolve('consumer.ts'), consumer);
  const options: ts.CompilerOptions = {
    noEmit: true, strict: true, skipLibCheck: false, types: ['xrm'], target: ts.ScriptTarget.ES2022,
  };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError, shouldCreateNewSourceFile) => {
    const input = inputs.get(path.resolve(name));
    return input === undefined ? original(name, language, onError, shouldCreateNewSourceFile) :
      ts.createSourceFile(name, input, language, true);
  };
  const program = ts.createProgram([...inputs.keys()], options, host);
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, host));
});

test('normalizes Dataverse form JSON, separates control and attribute names, and removes unused source fields', () => {
  const source = { environment: 'https://EXAMPLE.crm.dynamics.com/', selection: { kind: 'entities', names: ['contact', 'contact'] } } as const;
  const wrapped = (...values: unknown[]) => ({ $values: values });
  const control = { Control: { Id: 'mobilephone1', DataFieldName: 'mobilephone', ClassId: null } };
  const row = { Cells: wrapped(control, {}) };
  const section = { Name: 'Details', Rows: wrapped(row) };
  const tab = { Name: 'Tab', Columns: wrapped({ Sections: wrapped(section) }) };
  const raw = {
    formid: '11111111-1111-1111-1111-111111111111', name: 'Contact', objecttypecode: 'contact', type: 2,
    formjson: JSON.stringify({ Tabs: wrapped(tab), FormLibraries: ['omitted'] }),
  };
  const snapshot = normalizeMetadata({ ...source, selection: { ...source.selection, names: [...source.selection.names] } }, [raw], {
    contact: [
      { LogicalName: 'mobilephone', AttributeType: 'String', Description: 'omitted' },
      { LogicalName: 'activities', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } },
      { LogicalName: 'image', AttributeType: 'Virtual', AttributeTypeName: { Value: 'ImageType' } },
      { LogicalName: 'legacy', AttributeType: 'Virtual' },
    ],
  });
  assert.deepEqual(snapshot.tables[0].attributes, [
    { name: 'activities', kind: 'MultiSelectPicklistType' },
    { name: 'image', kind: 'Virtual' },
    { name: 'legacy', kind: 'Virtual' },
    { name: 'mobilephone', kind: 'String' },
  ]);
  assert.deepEqual(snapshot.source, { environment: 'https://example.crm.dynamics.com', selection: { kind: 'entities', names: ['contact'] } });
  assert.deepEqual(snapshot.forms[0].tabs[0].sections[0].controls, [{ name: 'mobilephone1', attribute: 'mobilephone', classId: null }]);
  const serialized = serializeSnapshot(snapshot);
  assert(!serialized.includes('omitted'));
  assert.deepEqual(parseSnapshot(serialized), snapshot);
  assert.throws(() => normalizeMetadata(snapshot.source, [raw], {}), /table contact\.attributes/);
  assert.throws(() => normalizeMetadata(snapshot.source, [{ ...raw, formjson: '{' }], {}), /Invalid form JSON.*11111111/);

  const unnamedTab = { ...tab, Name: undefined };
  const unnamedSection = { ...section, Name: ' ' };
  const namedTab = { ...tab, Columns: wrapped({ Sections: wrapped(unnamedSection) }) };
  const unnamed = normalizeMetadata(snapshot.source, [{
    ...raw, formjson: JSON.stringify({ Tabs: wrapped(unnamedTab, namedTab) }),
  }], { contact: [{ LogicalName: 'mobilephone', AttributeType: 'String' }] });
  assert.equal(unnamed.forms[0].tabs[0].name, null);
  assert.equal(unnamed.forms[0].tabs[1].sections[0].name, null);
  const unnamedPlan = planDeclarations(parseSnapshot(serializeSnapshot(unnamed)));
  assert.match(unnamedPlan.files[0].content, /\(name: "mobilephone"\): Xrm.Attributes.StringAttribute;/);
  assert.match(unnamedPlan.files[0].content, /\(name: "Tab"\): Tab_1;/);
  assert.doesNotMatch(unnamedPlan.files[0].content, /\btype Tab_0\b|\btype Tab_1_Section_0\b/);
  assert(unnamedPlan.diagnostics.some(message => message.includes('tab at index 0 has no name')));
  assert(unnamedPlan.diagnostics.some(message => message.includes('section at index 0 in tab "Tab" has no name')));
});

test('uses portable and distinct paths and symbols regardless of discovery order', () => {
  const snapshot = parseSnapshot(fixture);
  const [main, quick] = snapshot.forms;
  snapshot.forms = [
    { ...main, name: 'CON' },
    { ...quick, kind: 'main', name: 'con' },
    { ...quick, id: '33333333-3333-3333-3333-333333333333', kind: 'main', name: '../A:B' },
  ];
  const plan = planDeclarations(snapshot);
  assert.equal(plan.diagnostics.length, 3);
  assert.equal(new Set(plan.files.map((file) => file.path.toLowerCase())).size, 3);
  assert.equal(new Set(plan.files.map(({ symbol }) => symbol)).size, 3);
  assert(plan.files.every(({ path }) => !path.includes('../') && !path.includes(':')));
  assert.deepEqual(planDeclarations({ ...snapshot, forms: [...snapshot.forms].reverse() }), plan);
  assert.equal(serializeSnapshot({ ...snapshot, forms: [...snapshot.forms].reverse() }), serializeSnapshot(snapshot));
});

test('rejects unsupported, empty, and inconsistent snapshots', () => {
  const snapshot = parseSnapshot(fixture);
  assert.throws(() => parseSnapshot('not json'), /not valid JSON/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, version: 99 })), /Unsupported snapshot version/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, forms: [] })), /no supported forms/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, tables: [] })), /tables must match/);
});
