import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { diffSnapshots, parseSnapshot, type Snapshot } from './index';

const before = parseSnapshot(readFileSync(path.resolve('test/fixtures/snapshot-diff-before.json'), 'utf8'));
const after = parseSnapshot(readFileSync(path.resolve('test/fixtures/snapshot-diff-after.json'), 'utf8'));
const main = '11111111-1111-4111-8111-111111111111';
const removedForm = '22222222-2222-4222-8222-222222222222';
const addedForm = '33333333-3333-4333-8333-333333333333';

type Report = ReturnType<typeof diffSnapshots>;
type Change = Report['changes'][number];

function under(change: Change, ...location: Change['location']): boolean {
  return location.every((segment, index) => change.location[index] === segment);
}

function hasImpact(changes: Report['changes'], impact: Change['impact'], ...location: Change['location']): void {
  assert(changes.some(change => change.impact === impact && under(change, ...location)),
    `Expected ${impact} at ${JSON.stringify(location)}`);
}

function hasFormImpact(changes: Report['changes'], impact: Change['impact'], ...names: string[]): void {
  assert(changes.some(change => change.impact === impact && under(change, 'forms', main)
    && names.every(name => change.location.includes(name))),
    `Expected ${impact} on the main form at ${names.join(' / ')}`);
}

function attribute(snapshot: Snapshot, name: string) {
  return snapshot.tables.find(table => table.name === 'contact')!.attributes.find(column => column.name === name)!;
}

function mainForm(snapshot: Snapshot) {
  return snapshot.forms.find(form => form.id === main)!;
}

function quickView(snapshot: Snapshot) {
  return mainForm(snapshot).tabs[0].sections[0].controls.find(control => control.name === 'account_preview')!;
}

function reversed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reversed).reverse();
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reversed(child)]));
  }
  return value;
}

function freeze(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
}

test('reports form, layout, control, binding and column changes with locations and impacts', () => {
  const report = diffSnapshots(before, after);
  const { changes, summary } = report;
  assert.equal(report.version, 1);
  assert.deepEqual(summary, {
    potentiallyBreaking: changes.filter(change => change.impact === 'potentially-breaking').length,
    additive: changes.filter(change => change.impact === 'additive').length,
    informational: changes.filter(change => change.impact === 'informational').length,
  });
  for (const change of changes) {
    assert.equal(typeof change.code, 'string');
    assert(change.code.length);
    assert.equal(typeof change.message, 'string');
    assert(change.message.length);
    assert(change.location.length && change.location.every(segment => ['string', 'number'].includes(typeof segment)));
  }

  hasImpact(changes, 'potentially-breaking', 'forms', removedForm);
  hasImpact(changes, 'additive', 'forms', addedForm);
  hasFormImpact(changes, 'potentially-breaking', 'archived_tab');
  hasFormImpact(changes, 'additive', 'current_tab');
  hasFormImpact(changes, 'potentially-breaking', 'old_section');
  hasFormImpact(changes, 'additive', 'new_section');
  hasFormImpact(changes, 'potentially-breaking', 'legacy_control');
  hasFormImpact(changes, 'additive', 'modern_control');
  hasFormImpact(changes, 'potentially-breaking', 'header_legacy');
  hasFormImpact(changes, 'additive', 'header_score');
  hasFormImpact(changes, 'potentially-breaking', 'header_firstname');
  hasFormImpact(changes, 'potentially-breaking', 'account_preview', 'preview_phone');
  hasFormImpact(changes, 'additive', 'account_preview', 'preview_number');
  hasFormImpact(changes, 'potentially-breaking', 'name_display');
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'attributes', 'new_legacy');
  hasImpact(changes, 'additive', 'tables', 'contact', 'attributes', 'new_modern');
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'attributes', 'new_score');
});

test('reports form binding membership independently of table column membership', () => {
  const left = structuredClone(before);
  const right = structuredClone(left);
  // firstname remains bound in the header; the last binding of new_legacy is removed.
  mainForm(right).header!.pop();
  mainForm(right).tabs[0].sections[0].controls[1].attribute = 'lastname';
  const { changes } = diffSnapshots(left, right);
  hasFormImpact(changes, 'potentially-breaking', 'attributes', 'new_legacy');
  hasFormImpact(changes, 'additive', 'attributes', 'lastname');
  assert(!changes.some(change => under(change, 'forms', main, 'attributes', 'firstname')));
  assert(!changes.some(change => under(change, 'tables')));
});

test('reports Choice values and localized labels, lookup targets and all three Web API flags', () => {
  const { changes } = diffSnapshots(before, after);
  const columns = ['tables', 'contact', 'attributes'] as const;
  hasImpact(changes, 'potentially-breaking', ...columns, 'statuscode', 'options', 1);
  hasImpact(changes, 'additive', ...columns, 'statuscode', 'options', 3);
  assert(changes.some(change => under(change, ...columns, 'statuscode') && change.location.includes(2)
    && change.impact === 'potentially-breaking' && change.before === 'Active' && change.after === 'Enabled'),
    'Expected a potentially breaking localized label change for the retained Choice value 2');
  hasImpact(changes, 'potentially-breaking', ...columns, 'parentcustomerid', 'targets', 'account');
  hasImpact(changes, 'additive', ...columns, 'parentcustomerid', 'targets', 'lead');
  hasImpact(changes, 'potentially-breaking', ...columns, 'new_apipermissions', 'webApi', 'read');
  hasImpact(changes, 'potentially-breaking', ...columns, 'new_apipermissions', 'webApi', 'create');
  hasImpact(changes, 'additive', ...columns, 'new_apipermissions', 'webApi', 'update');
  assert(changes.some(change => under(change, ...columns, 'new_apipermissions', 'webApi', 'read')
    && change.before === true && change.after === false));

  const reverse = diffSnapshots(after, before).changes;
  hasImpact(reverse, 'additive', ...columns, 'statuscode', 'options', 1);
  hasImpact(reverse, 'potentially-breaking', ...columns, 'statuscode', 'options', 3);
  hasImpact(reverse, 'additive', ...columns, 'new_apipermissions', 'webApi', 'read');
  hasImpact(reverse, 'potentially-breaking', ...columns, 'new_apipermissions', 'webApi', 'update');
});

test('compares captured columns on both sides but treats single-sided tables without supported forms as unconfirmed', () => {
  const report = diffSnapshots(before, after);
  hasImpact(report.changes, 'additive', 'tables', 'account', 'attributes', 'accountnumber');
  for (const table of ['new_coveragebefore', 'new_coverageafter']) {
    const changes = report.changes.filter(change => under(change, 'tables', table));
    assert(changes.length > 0, `Expected an informational coverage change for ${table}`);
    assert(changes.every(change => change.impact === 'informational'));
  }
});

test('ignores deep reordering without mutating either input, including when there are real changes', () => {
  const left = reversed(before) as Snapshot;
  const right = reversed(after) as Snapshot;
  freeze(left);
  freeze(right);

  assert.deepEqual(diffSnapshots(before, structuredClone(before)), {
    version: 1, changes: [], diagnostics: [], summary: { potentiallyBreaking: 0, additive: 0, informational: 0 },
  });
  assert.deepEqual(diffSnapshots(before, left), diffSnapshots(before, before));
  assert.deepEqual(diffSnapshots(left, right), diffSnapshots(before, after));
});

test('does not confuse missing optional captures with explicit empty collections or false flags', () => {
  const missing = structuredClone(before);
  delete mainForm(missing).header;
  delete quickView(missing).quickViewControls;
  delete attribute(missing, 'statuscode').options;
  delete attribute(missing, 'statuscode').optionLabels;
  delete attribute(missing, 'parentcustomerid').targets;
  delete attribute(missing, 'new_apipermissions').webApi;

  for (const report of [diffSnapshots(before, missing), diffSnapshots(missing, before)]) {
    assert.equal(report.summary.potentiallyBreaking, 0);
    assert.equal(report.summary.additive, 0);
    assert(report.diagnostics.length || report.summary.informational, 'Expected incomplete capture to be visible');
  }

  const empty = structuredClone(before);
  mainForm(empty).header = [];
  quickView(empty).quickViewControls = [];
  attribute(empty, 'statuscode').options = [];
  attribute(empty, 'statuscode').optionLabels = [];
  attribute(empty, 'parentcustomerid').targets = [];
  attribute(empty, 'new_apipermissions').webApi = { read: false, create: false, update: false };

  const { changes } = diffSnapshots(before, empty);
  hasFormImpact(changes, 'potentially-breaking', 'header_firstname');
  hasFormImpact(changes, 'potentially-breaking', 'account_preview', 'preview_phone');
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'attributes', 'statuscode', 'options', 1);
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'attributes', 'parentcustomerid', 'targets', 'account');
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'attributes', 'new_apipermissions', 'webApi', 'read');
  assert.equal(diffSnapshots(missing, empty).summary.potentiallyBreaking, 0);
  assert.equal(diffSnapshots(missing, empty).summary.additive, 0);
});

test('treats omitted Choice labels as uncaptured even when their numeric values are present', () => {
  const missing = structuredClone(before);
  delete attribute(missing, 'statuscode').optionLabels;
  const labels = ['tables', 'contact', 'attributes', 'statuscode'] as const;
  const { changes } = diffSnapshots(before, missing);
  hasImpact(changes, 'informational', ...labels);
  assert(changes.every(change => change.impact === 'informational'));

  const empty = structuredClone(before);
  attribute(empty, 'statuscode').optionLabels = [];
  assert(diffSnapshots(before, empty).changes.some(change => under(change, ...labels)
    && change.location.includes(2) && change.impact === 'potentially-breaking' && change.before === 'Active'));
});

test('duplicate lookup names and unnamed layout containers remain stable under reordering', () => {
  const left = structuredClone(before);
  const form = mainForm(left);
  const [tab] = form.tabs;
  const [section] = tab.sections;
  section.controls.push({ ...section.controls[0], attribute: 'lastname' });
  tab.sections.push({ name: section.name, controls: [{ name: 'second_section', attribute: null, classId: null }] });
  form.tabs.push({ name: tab.name, sections: [{ name: 'duplicate_tab_section', controls: [] }] });
  form.tabs.push({ name: null, sections: [{ name: null, controls: [{ name: 'unnamed_layout_control', attribute: null, classId: null }] }] });

  const report = diffSnapshots(left, reversed(left) as Snapshot);
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.diagnostics, diffSnapshots(left, left).diagnostics);
});

test('distinguishes ambiguous layout edits from the loss of a unique typed lookup', () => {
  const other = structuredClone(before);
  const form = mainForm(other);
  form.tabs[0].sections.push({ name: 'identity', controls: [] });
  form.tabs.push({ name: null, sections: [{ name: null, controls: [] }] });

  const { changes } = diffSnapshots(before, other);
  hasFormImpact(changes, 'potentially-breaking', 'identity');
  hasFormImpact(changes, 'informational', 'identity');
  assert(changes.some(change => under(change, 'forms', main, 'tabs') && change.impact === 'informational'
    && !change.location.includes('identity')), 'Expected an informational change for the unnamed layout');
  assert(!changes.some(change => under(change, 'forms', main, 'tabs') && change.impact === 'potentially-breaking'
    && !change.location.includes('identity')), 'Unnamed layouts have no named lookup to lose');
});

test('accepts equal capture selectors across environments with an informational diagnostic', () => {
  const other = structuredClone(before);
  other.source = { ...other.source, environment: after.source.environment };
  const report = diffSnapshots(before, other);
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.summary, { potentiallyBreaking: 0, additive: 0, informational: 0 });
  assert(report.diagnostics.some(message => /environment/i.test(message)));
});

test('compares the shared scope and marks members outside it informational when selectors differ', () => {
  const scoped = (selection: Snapshot['source']['selection']): Snapshot => ({
    ...before, source: { ...before.source, selection },
  });
  const all = scoped({ kind: 'all' });
  const firstSolution = scoped({ kind: 'solution', name: 'FirstSolution' });
  const secondSolution = scoped({ kind: 'solution', name: 'SecondSolution' });
  const widerEntitySet = scoped({
    kind: 'entities', names: ['account', 'contact', 'new_coverageafter', 'new_coveragebefore', 'lead'],
  });
  for (const [left, right] of [[before, all], [firstSolution, secondSolution], [before, widerEntitySet]]) {
    const report = diffSnapshots(left, right);
    assert(report.diagnostics.some(message => /capture scopes/i.test(message)));
    assert.equal(report.summary.potentiallyBreaking, 0);
    assert.equal(report.summary.additive, 0);
  }
  assert.deepEqual(diffSnapshots(all, all).diagnostics, []);
  assert.deepEqual(diffSnapshots(firstSolution, structuredClone(firstSolution)).diagnostics, []);
});

test('treats a newly covered table and form as informational when only the selection widened', () => {
  const narrow = structuredClone(before);
  narrow.source.selection = { kind: 'entities', names: ['contact'] };
  narrow.tables = narrow.tables.filter(table => table.name === 'contact');
  narrow.forms = narrow.forms.filter(form => form.table === 'contact');
  const wider = structuredClone(before);
  wider.source.selection = { kind: 'entities', names: ['account', 'contact'] };
  wider.forms.push({ ...structuredClone(before.forms[0]), id: '33333333-3333-3333-3333-333333333333', table: 'account', name: 'Account Main' });

  const report = diffSnapshots(narrow, wider);
  assert(report.diagnostics.some(message => /capture scopes/i.test(message)));
  const formScope = report.changes.find(change => change.code === 'form-scope-unconfirmed');
  assert.ok(formScope, 'an account form outside the shared scope must be informational');
  assert.equal(formScope.impact, 'informational');
  assert(!report.changes.some(change => change.code === 'form-added'));
  const tableScope = report.changes.find(change => change.code === 'table-capture-unconfirmed' && change.location[1] === 'account');
  assert.ok(tableScope, 'an account table outside the shared scope must not be additive');
  assert.equal(tableScope.impact, 'informational');
  assert(!report.changes.some(change => change.code === 'table-added'));
});

test('treats one-sided forms and form-derived tables as informational when the form filters differ', () => {
  const narrowed = scopedSnapshot({ types: ['main'] });
  const widened = scopedSnapshot({ types: ['main'], states: ['active', 'inactive'] });
  widened.forms.push({ id: addedForm, table: 'account', kind: 'main', name: 'Account Main', tabs: [] });
  widened.tables.push({ name: 'account', attributes: [] });

  const report = diffSnapshots(narrowed, widened);
  assert(report.diagnostics.some(message => /different form filters/i.test(message)));
  const added = report.changes.find(change => change.location[1] === addedForm);
  assert.ok(added, 'the one-sided form must be reported');
  assert.equal(added.code, 'form-filter-unconfirmed');
  assert.equal(added.impact, 'informational');
  assert(!report.changes.some(change => change.code === 'form-added'));
  assert(!report.changes.some(change => change.code === 'table-added'));
  const table = report.changes.find(change => change.location[1] === 'account');
  assert.ok(table, 'the form-derived table must be reported');
  assert.equal(table.code, 'table-capture-unconfirmed');
  assert.equal(table.impact, 'informational');
  assert.equal(report.summary.potentiallyBreaking, 0);
  assert.equal(report.summary.additive, 0);
});

test('confirms one-sided forms for a type-only filter but not for a name or state filter', () => {
  const withoutQuickCreate = structuredClone(before);
  withoutQuickCreate.forms = withoutQuickCreate.forms.filter(form => form.id !== quickCreate);
  const formLocation = ['forms', quickCreate] as const;
  function classify(filter: Snapshot['source']['formFilter']): Change | undefined {
    const left = structuredClone(before);
    const right = structuredClone(withoutQuickCreate);
    left.source.formFilter = filter;
    right.source.formFilter = filter;
    return diffSnapshots(left, right).changes.find(change => under(change, ...formLocation));
  }

  for (const filter of [
    { names: ['Contact'] },
    { states: ['active'] },
  ] as Snapshot['source']['formFilter'][]) {
    const change = classify(filter);
    assert.ok(change, 'the one-sided form must be reported');
    assert.equal(change.code, 'form-filter-unconfirmed');
    assert.equal(change.impact, 'informational');
  }

  const confirmed = classify({ types: ['main', 'quickcreate'] });
  assert.ok(confirmed, 'the one-sided form must be reported');
  assert.equal(confirmed.code, 'form-removed');
  assert.equal(confirmed.impact, 'potentially-breaking');
});

test('classifies process-field loss as informational when only one snapshot captures Main forms', () => {
  const left = processSnapshot('main');
  const right = processSnapshot('quickcreate');
  right.tables[0].processFields = ['new_step_one'];
  const { changes } = diffSnapshots(left, right);
  const removed = changes.find(change => change.code === 'process-field-removed');
  assert.ok(removed, 'the lost process field must be reported');
  assert.equal(removed.impact, 'informational');
  assert(!changes.some(change => change.code === 'process-field-removed' && change.impact === 'potentially-breaking'));
});

test('classifies process-field loss as potentially breaking when both snapshots capture Main forms', () => {
  const left = processSnapshot('main');
  const right = processSnapshot('main');
  right.tables[0].processFields = ['new_step_one'];
  const { changes } = diffSnapshots(left, right);
  hasImpact(changes, 'potentially-breaking', 'tables', 'contact', 'processFields', 'new_step_two');
});

const quickCreate = '22222222-2222-4222-8222-222222222222';

/** A snapshot in a shared selection with only the contact Main form, for filter-classification cases. */
function scopedSnapshot(formFilter?: Snapshot['source']['formFilter']): Snapshot {
  return {
    version: 1,
    source: {
      environment: 'https://filter.example.crm.dynamics.com',
      selection: { kind: 'entities', names: ['account', 'contact'] },
      ...(formFilter ? { formFilter } : {}),
    },
    forms: [{ id: main, table: 'contact', kind: 'main', name: 'Contact', tabs: [] }],
    tables: [{ name: 'contact', attributes: [] }],
  };
}

/** A snapshot whose single contact form can be Main or Quick Create, to drive process-field capture. */
function processSnapshot(kind: 'main' | 'quickcreate'): Snapshot {
  return {
    version: 1,
    source: { environment: 'https://filter.example.crm.dynamics.com', selection: { kind: 'entities', names: ['contact'] } },
    forms: [{ id: main, table: 'contact', kind, name: 'Contact', tabs: [] }],
    tables: [{ name: 'contact', attributes: [], processFields: ['new_step_one', 'new_step_two'] }],
  };
}

