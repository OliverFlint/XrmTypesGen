import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { normalizeMetadata, parseSnapshot, planDeclarations, referencedQuickViewIds, serializeSnapshot } from './index';
import {
  describeFormFilter, formFilterMatches, formFiltersEqual, formNameMatcher, globToRegExp,
  isFormFilterEmpty, normalizeFormFilter,
} from './index';
import type { FormFilter } from './index';

// Accepts deliberately loose (case-variant or unknown) values to exercise normalization.
const loose = (value: unknown) => value as FormFilter;

const fixture = readFileSync(path.resolve('test/fixtures/forms.snapshot.json'), 'utf8');

test('emits strictly typed form and collection lookups that compile with the base Xrm API', () => {
  const snapshot = parseSnapshot(fixture);
  const detailControls = snapshot.forms[0].tabs[1].sections[0].controls;
  detailControls.find(control => control.name === 'subgrid_Entitlement')!.entityName = 'entitlement';
  detailControls.push({
    name: 'sample_quickview', attribute: null, classId: '69af7dca-2e3b-4ee7-9201-0da731dd2413',
    quickViewControls: [{ name: 'emailaddress1', attribute: 'emailaddress1', classId: '4273edbd-ac1d-40d3-9fb2-095c621b552d' }],
  });
  snapshot.forms[0].tabs[0].sections[0].controls.push({
    name: 'custom phone "α"', attribute: 'mobilephone', classId: 'f9a8a302-114e-466a-b582-6771b2ae0d92',
  }, {
    name: 'activities1', attribute: 'activities', classId: '4aa28ab7-9c13-4f57-a73d-ad894d048b5f',
  }, {
    name: 'preferredactivity', attribute: 'preferredactivity', classId: '3ef39988-22bb-4f0b-bbbe-64b5a3748aee',
  }, {
    name: 'sample_account', attribute: 'sample_account', classId: '270bd3db-d9af-4782-9025-509e298dec0a',
  });
  snapshot.tables[0].attributes.find(attribute => attribute.name === 'parentcustomerid')!.targets = ['account', 'contact'];
  snapshot.tables[0].attributes.push(
    { name: 'activities', kind: 'MultiSelectPicklistType', options: [1, 2] },
    { name: 'preferredactivity', kind: 'Picklist', options: [3, 4] },
    { name: 'sample_account', kind: 'Lookup', targets: ['account'] },
  );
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
    const customer = form.getControl('parentcustomerid');
    const baseLookup: Xrm.Controls.LookupControl = customer;
    type CustomerTarget = Expect<Equal<ReturnType<typeof customer.getEntityTypes>[number], 'account' | 'contact'>>;
    customer.setEntityTypes(['account', 'contact']);
    customer.addCustomFilter('<filter/>');
    customer.addCustomFilter('<filter/>', 'contact');
    customer.addCustomView('id', 'account', 'Accounts', '<fetch/>', '<grid/>', false);
    customer.getAttribute().setValue([{ id: 'id', entityType: 'contact' }]);
    form.getAttribute('parentcustomerid').setValue([{ id: 'id', entityType: 'account' }, { id: 'id2', entityType: 'contact' }]);
    // @ts-expect-error The customer lookup does not target leads.
    customer.addCustomFilter('<filter/>', 'lead');
    // @ts-expect-error The customer lookup does not target leads.
    customer.addCustomView('id', 'lead', 'Leads', '<fetch/>', '<grid/>', false);
    // @ts-expect-error The customer lookup does not target leads.
    customer.setEntityTypes(['lead']);
    // @ts-expect-error This lookup targets accounts only.
    form.getControl('sample_account').getAttribute().setValue([{ id: 'id', entityType: 'contact' }]);
    const date = form.getAttribute('birthdate');
    type DateType = Expect<Equal<ReturnType<typeof date.getValue>, Date | null>>;
    type EntityDateType = Expect<Equal<typeof date, ReturnType<typeof entityDate>>>;
    function entityDate() { return form.data.entity.attributes.get('birthdate'); }
    date.setValue(new Date());
    // @ts-expect-error A date attribute excludes string values.
    date.setValue('yesterday');
    form.getAttribute('mobilephone').setValue('123');
    const activities = form.getAttribute('activities');
    type ActivitiesType = Expect<Equal<ReturnType<typeof activities.getValue>, (1 | 2)[] | null>>;
    activities.setValue([1, 2]);
    // @ts-expect-error Multi-select Choices take an array of values.
    activities.setValue(1);
    form.data.attributes.get('activities').setValue([2]);
    const activitiesControl = form.getControl('activities1');
    const baseActivitiesControl: Xrm.Controls.MultiSelectOptionSetControl = activitiesControl;
    // @ts-expect-error 3 belongs to a different column.
    activitiesControl.getAttribute().setValue([3]);
    form.ui.controls.get('activities1').getAttribute().setValue([1]);
    form.ui.tabs.get('SUMMARY_TAB').sections.get('CUSTOMER_DETAILS_TAB').controls.get('activities1').getOptions();
    const preferred = form.getControl('preferredactivity').getAttribute();
    type PreferredType = Expect<Equal<ReturnType<typeof preferred.getValue>, 3 | 4 | null>>;
    preferred.setValue(3);
    // @ts-expect-error 1 belongs to the multi-select column.
    preferred.setValue(1);
    const mobile = form.getControl('mobilephone1');
    const baseMobile: Xrm.Controls.StringControl = mobile;
    const mobileFromAttribute = form.getAttribute('mobilephone').controls.get('mobilephone1');
    type MobileType = Expect<Equal<typeof mobile, typeof mobileFromAttribute>>;
    form.getControl('mobilephone1').getAttribute().controls.get('mobilephone').setDisabled(false);
    mobile.setDisabled(true);
    const grid = form.getControl('subgrid_Entitlement');
    const baseGrid: Xrm.Controls.GridControl = grid;
    type GridTable = Expect<Equal<ReturnType<typeof grid.getEntityName>, 'entitlement'>>;
    const quickView = form.ui.quickForms.get('sample_quickview');
    const quickEmail = quickView.getControl('emailaddress1');
    type QuickEmail = Expect<Equal<typeof quickEmail, Xrm.Controls.StringControl | null>>;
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
      {
        LogicalName: 'activities', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' },
        OptionSet: { Options: [{ Value: 2 }, { Value: 1 }, { Value: 2 }] },
      },
      { LogicalName: 'image', AttributeType: 'Virtual', AttributeTypeName: { Value: 'ImageType' } },
      { LogicalName: 'legacy', AttributeType: 'Virtual' },
      { LogicalName: 'customerid', AttributeType: 'Customer', Targets: ['contact', 'account', 'account'] },
    ],
  });
  assert.deepEqual(snapshot.tables[0].attributes, [
    { name: 'activities', kind: 'MultiSelectPicklistType', options: [1, 2] },
    { name: 'customerid', kind: 'Customer', targets: ['account', 'contact'] },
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

  const quickId = '33333333-3333-3333-3333-333333333333';
  const grid = { Control: {
    Id: 'sample_grid', ClassId: 'e7a81278-8635-4d9e-8d4d-59480b391c5b',
    Parameters: wrapped({ Name: 'TargetEntityType', Value: 'contact' }),
  } };
  const quick = { Control: {
    Id: 'sample_quickview', ClassId: '5c5600e0-1d6e-4205-a272-be80da87fd42',
    Parameters: wrapped({ Name: 'QuickForms', Value: `<QuickFormIds><QuickFormId entityname="contact">{${quickId}}</QuickFormId></QuickFormIds>` }),
  } };
  const parent = { ...raw, formjson: JSON.stringify({
    Header: { Controls: wrapped({ ...control.Control, Id: 'header_mobilephone' }) },
    Tabs: wrapped({
      ...tab, Columns: wrapped({ Sections: wrapped({ ...section, Rows: wrapped({ Cells: wrapped(grid, quick) }) }) }),
    }),
  }) };
  assert.deepEqual(referencedQuickViewIds([parent]), [quickId]);
  const withQuickView = normalizeMetadata(snapshot.source, [parent], { contact: [{
    LogicalName: 'sample_choice', AttributeType: 'Picklist', IsValidForRead: true, IsValidForUpdate: true,
    OptionSet: { Options: [{ Value: 1, Label: { UserLocalizedLabel: { Label: 'Example choice' } } }] },
  }] }, [{ ...raw, formid: quickId }], [{
    primaryentitytypecode: 'contact',
    clientdata: JSON.stringify({ Steps: [{ Field: { AttributeName: 'mobilephone' } }] }),
  }]);
  const [normalizedGrid, normalizedQuick] = withQuickView.forms[0].tabs[0].sections[0].controls;
  assert.equal(normalizedGrid.entityName, 'contact');
  assert.equal(withQuickView.forms[0].header?.[0].name, 'header_mobilephone');
  assert.deepEqual(withQuickView.tables[0].processFields, ['mobilephone']);
  assert.deepEqual(withQuickView.tables[0].attributes[0].optionLabels, [{ value: 1, label: 'Example choice' }]);
  assert.deepEqual(withQuickView.tables[0].attributes[0].webApi, { read: true, create: false, update: true });
  assert.deepEqual(normalizedQuick.quickViewControls, [{ name: 'mobilephone1', attribute: 'mobilephone', classId: null }]);
  assert.deepEqual(parseSnapshot(serializeSnapshot(withQuickView)), withQuickView);

  const unnamedTab = { ...tab, Name: undefined };
  const unnamedSection = { ...section, Name: ' ' };
  const namedTab = { ...tab, Columns: wrapped({ Sections: wrapped(unnamedSection) }) };
  const unnamed = normalizeMetadata(snapshot.source, [{
    ...raw, formjson: JSON.stringify({ Tabs: wrapped(unnamedTab, namedTab) }),
  }], { contact: [{ LogicalName: 'mobilephone', AttributeType: 'String' }] });
  assert.equal(unnamed.forms[0].tabs[0].name, null);
  assert.equal(unnamed.forms[0].tabs[1].sections[0].name, null);
  const unnamedPlan = planDeclarations(parseSnapshot(serializeSnapshot(unnamed)));
  assert.match(unnamedPlan.files[0].content, /\(name: "mobilephone"\): Attribute_0;/);
  assert.match(unnamedPlan.files[0].content, /} & Xrm.Attributes.StringAttribute;/);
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

function compile(files: { path: string; content: string }[], consumer: string): readonly ts.Diagnostic[] {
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
  return ts.getPreEmitDiagnostics(program);
}

function formatDiagnostics(errors: readonly ts.Diagnostic[]): string {
  return errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n')).join('\n');
}

test('emits opt-in strict name types that compile against the generated overloads', () => {
  const { files, diagnostics } = planDeclarations(parseSnapshot(fixture));
  assert.equal(diagnostics.length, 0);
  const consumer = `
    type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
    type Expect<T extends true> = T;
    declare const runtimeName: string;
    import Main = Xrm.Ext.Forms.contact.main.Contact;
    const form = null as unknown as Main.Form;
    const attribute = 'birthdate' satisfies Main.AttributeName;
    const control = 'subgrid_Entitlement' satisfies Main.ControlName;
    const tab = 'DETAILS_TAB' satisfies Main.TabName;
    const section = 'CUSTOMER_DETAILS_TAB' satisfies Main.SectionName<'SUMMARY_TAB'>;
    const date = form.getAttribute(attribute);
    type DateValue = Expect<Equal<ReturnType<typeof date.getValue>, Date | null>>;
    form.getControl(control).refresh();
    form.ui.tabs.get(tab);
    form.ui.tabs.get('SUMMARY_TAB').sections.get(section);
    const byName = form.getAttribute(runtimeName);
    const byIndex: Xrm.Controls.Control | null = form.getControl(0);
    // @ts-expect-error Unknown attribute name.
    const misspelledAttribute = 'birtdate' satisfies Main.AttributeName;
    // @ts-expect-error Unknown control name.
    const misspelledControl = 'subgrid_Entitlements' satisfies Main.ControlName;
    // @ts-expect-error Unknown tab name.
    const misspelledTab = 'SUMMARY' satisfies Main.TabName;
    // @ts-expect-error A valid section of a different tab.
    const wrongSection = 'CUSTOMER_DETAILS_TAB' satisfies Main.SectionName<'DETAILS_TAB'>;
    // @ts-expect-error A section name is not a tab name.
    const sectionAsTab = 'CUSTOMER_DETAILS_TAB' satisfies Main.TabName;
  `;
  const errors = compile(files, consumer);
  assert.equal(errors.length, 0, formatDiagnostics(errors));
});

test('excludes ambiguous and unnamed lookups from strict name types', () => {
  const snapshot = parseSnapshot(fixture);
  const main = snapshot.forms[0];
  main.tabs[1].sections[0].controls.push({ name: 'mobilephone', attribute: 'mobilephone', classId: null });
  main.tabs.push({ name: 'EMPTY_TAB', sections: [{ name: null, controls: [] }] });
  const content = planDeclarations(snapshot).files.find((file) => file.path.endsWith('main/Contact.d.ts'))!.content;
  assert.match(content, /type AttributeName = [^;]*"mobilephone"/);
  assert.doesNotMatch(content, /type ControlName = [^;]*"mobilephone"/);
  assert.match(content, /type TabName = [^;]*"EMPTY_TAB"/);
  assert.match(content, /"EMPTY_TAB": never;/);
});

test('emits never for strict name types when a form has no named lookups', () => {
  const snapshot = parseSnapshot(fixture);
  for (const form of snapshot.forms) {
    form.tabs = form.tabs.map((tab) => ({
      name: null, sections: tab.sections.map((section) => ({ name: null, controls: section.controls })),
    }));
  }
  const content = planDeclarations(snapshot).files.find((file) => file.path.endsWith('main/Contact.d.ts'))!.content;
  assert.match(content, /type TabName = never;/);
  assert.match(content, /type SectionName<Tab extends TabName> = never;/);
});

test('rejects unsupported, empty, and inconsistent snapshots', () => {
  const snapshot = parseSnapshot(fixture);
  assert.throws(() => parseSnapshot('not json'), /not valid JSON/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, version: 99 })), /Unsupported snapshot version/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, forms: [] })), /no supported forms/);
  assert.throws(() => parseSnapshot(JSON.stringify({ ...snapshot, tables: [] })), /tables must match/);
});

test('normalizes, compares, and describes form filters deterministically', () => {
  assert.equal(isFormFilterEmpty(undefined), true);
  assert.equal(isFormFilterEmpty({}), true);
  assert.equal(isFormFilterEmpty({ types: [], names: ['  '] }), true);
  assert.equal(isFormFilterEmpty({ types: ['main'] }), false);
  assert.equal(isFormFilterEmpty({ names: ['Sales*'] }), false);

  assert.equal(normalizeFormFilter(undefined), undefined);
  assert.equal(normalizeFormFilter({}), undefined);
  assert.equal(normalizeFormFilter({ types: [], states: [], names: [] }), undefined);
  assert.deepEqual(normalizeFormFilter(loose({ types: ['QUICKCREATE', 'main', 'main'] })), { types: ['main', 'quickcreate'] });
  assert.deepEqual(normalizeFormFilter(loose({ states: ['Active', 'INACTIVE'] })), { states: ['active', 'inactive'] });
  assert.deepEqual(normalizeFormFilter({ names: ['Sales*', 'sales*', 'Account'] }), { names: ['Account', 'Sales*'] });
  // Unknown enum values are dropped, leaving an empty filter.
  assert.equal(normalizeFormFilter(loose({ types: ['bogus'] })), undefined);

  assert.equal(formFiltersEqual(undefined, {}), true);
  assert.equal(formFiltersEqual({ types: ['main'] }, loose({ types: ['MAIN'] })), true);
  assert.equal(formFiltersEqual({ names: ['Sales*'] }, { names: ['sales*'] }), true);
  assert.equal(formFiltersEqual({ types: ['main'] }, { types: ['quickcreate'] }), false);
  assert.equal(formFiltersEqual(undefined, { states: ['active'] }), false);

  assert.equal(describeFormFilter(undefined), 'all forms');
  assert.equal(
    describeFormFilter({ types: ['quickcreate', 'main'], states: ['active'], names: ['Sales*'] }),
    'types main|quickcreate; states active; names "Sales*"',
  );
});

test('matches whole-name globs case-insensitively and supports escaping', () => {
  assert.equal(formNameMatcher(undefined)('anything'), true);
  assert.equal(formNameMatcher([])('anything'), true);

  const sales = formNameMatcher(['Sales*']);
  assert.equal(sales('Sales Order'), true);
  assert.equal(sales('sales order'), true);
  assert.equal(sales('ReSales'), false);
  assert.equal(sales('Sales'), true);

  assert.equal(formNameMatcher(['?ales'])('Sales'), true);
  assert.equal(formNameMatcher(['Sales'])('Sales'), true);
  assert.equal(formNameMatcher(['Sales'])('Sales Order'), false);
  assert.equal(formNameMatcher(['Sales*', 'Support'])('Support'), true);

  // A backslash escapes the next character, so '*' becomes a literal.
  const literalStar = formNameMatcher(['Sales\\*']);
  assert.equal(literalStar('Sales*'), true);
  assert.equal(literalStar('SalesX'), false);

  // Regex metacharacters in a pattern are matched literally.
  assert.equal(globToRegExp('a.b').test('a.b'), true);
  assert.equal(globToRegExp('a.b').test('aXb'), false);

  assert.equal(formFilterMatches(undefined, { kind: 'main', state: 1, name: 'Any' }), true);
  assert.equal(formFilterMatches({}, { kind: 'main', state: 1, name: 'Any' }), true);
  assert.equal(formFilterMatches({ types: ['main'] }, { kind: 'main', state: 1, name: 'Any' }), true);
  assert.equal(formFilterMatches({ types: ['main'] }, { kind: 'quickcreate', state: 1, name: 'Any' }), false);
  assert.equal(formFilterMatches({ types: ['main', 'quickcreate'] }, { kind: 'quickcreate', state: 0, name: 'Any' }), true);
  assert.equal(formFilterMatches({ states: ['active'] }, { kind: 'main', state: 1, name: 'Any' }), true);
  assert.equal(formFilterMatches({ states: ['active'] }, { kind: 'main', state: 0, name: 'Any' }), false);
  assert.equal(formFilterMatches({ states: ['active'] }, { kind: 'main', state: 7, name: 'Any' }), false);
  assert.equal(formFilterMatches({ names: ['Sales*'] }, { kind: 'quickcreate', state: 1, name: 'Sales Order' }), true);
  assert.equal(formFilterMatches({ types: ['main'], names: ['Sales*'] }, { kind: 'main', state: 1, name: 'Support' }), false);
});

test('snapshots round-trip an optional form filter and omit it when empty', () => {
  const base = parseSnapshot(fixture);
  assert.equal('formFilter' in base.source, false);

  // Unfiltered snapshots serialize exactly as before: no formFilter key at all.
  const serializedBase = serializeSnapshot(base);
  assert(!serializedBase.includes('formFilter'));
  assert.deepEqual(parseSnapshot(serializedBase), base);

  const filtered = parseSnapshot(JSON.stringify({
    ...base,
    source: { ...base.source, formFilter: { types: ['MAIN'], states: ['ACTIVE'], names: ['Sales*', 'sales*'] } },
  }));
  assert.deepEqual(filtered.source.formFilter, { types: ['main'], states: ['active'], names: ['Sales*'] });
  assert.deepEqual(parseSnapshot(serializeSnapshot(filtered)), filtered);
  assert(serializeSnapshot(filtered).includes('"formFilter"'));

  const empty = parseSnapshot(JSON.stringify({ ...base, source: { ...base.source, formFilter: {} } }));
  assert.equal('formFilter' in empty.source, false);

  assert.throws(
    () => parseSnapshot(JSON.stringify({ ...base, source: { ...base.source, formFilter: { types: ['bogus'] } } })),
    /source\.formFilter\.types\[0\]/,
  );
  assert.throws(
    () => parseSnapshot(JSON.stringify({ ...base, source: { ...base.source, formFilter: { names: [''] } } })),
    /source\.formFilter\.names\[0\]/,
  );
  assert.throws(
    () => parseSnapshot(JSON.stringify({ ...base, source: { ...base.source, formFilter: { unexpected: [] } } })),
    /source\.formFilter/,
  );
});
