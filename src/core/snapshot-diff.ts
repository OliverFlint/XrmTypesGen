import { describeFormFilter, formFiltersEqual } from './form-filter';
import type { FormFilter } from './form-filter';
import { compare } from './model';
import type { Attribute, Control, Form, Selection, Snapshot } from './model';

export type SnapshotDiffValue = null | boolean | number | string | SnapshotDiffValue[] | { [key: string]: SnapshotDiffValue };
export type SnapshotChangeImpact = 'potentially-breaking' | 'additive' | 'informational';
type Location = readonly (string | number)[];
export type SnapshotChange = {
  code: string;
  impact: SnapshotChangeImpact;
  location: Location;
  message: string;
  before?: SnapshotDiffValue;
  after?: SnapshotDiffValue;
};
export type SnapshotDiffReport = {
  version: 1;
  changes: SnapshotChange[];
  diagnostics: string[];
  summary: { potentiallyBreaking: number; additive: number; informational: number };
};

type Emit = (code: string, impact: SnapshotChangeImpact, location: Location, message: string,
  before?: SnapshotDiffValue, after?: SnapshotDiffValue) => void;
type Key = string | number;
type Table = Snapshot['tables'][number];
const breaking = 'potentially-breaking';
const additive = 'additive';
const info = 'informational';

/** Impact assigned to a member that appears on only one side; capture changes can downgrade it to informational. */
type PresenceImpact = { added: SnapshotChangeImpact; removed: SnapshotChangeImpact };
const schemaImpact: PresenceImpact = { added: additive, removed: breaking };
const informationalImpact: PresenceImpact = { added: info, removed: info };

function keys<K extends Key>(left: Iterable<K>, right: Iterable<K> = []): K[] {
  return [...new Set([...left, ...right])].sort((a, b) =>
    typeof a === 'number' && typeof b === 'number' ? a - b : compare(String(a), String(b)));
}

function describeScope(selection: Selection): string {
  switch (selection.kind) {
    case 'all': return 'all';
    case 'entities': return `entities ${JSON.stringify(keys(selection.names))}`;
    case 'solution': return `solution ${JSON.stringify(selection.name)}`;
  }
}

function scopesDiffer(before: Selection, after: Selection): boolean {
  if (before.kind === 'solution' && after.kind === 'solution') {
    return before.name.toLowerCase() !== after.name.toLowerCase();
  }
  return describeScope(before) !== describeScope(after);
}

function selectionCovers(selection: Selection, table: string): boolean {
  switch (selection.kind) {
    case 'all': return true;
    case 'entities': return selection.names.includes(table);
    case 'solution': return true;
  }
}

/**
 * A form or table that appears on only one side is a confirmed addition or removal only when both
 * captures could have included its table. Different selector kinds, different solution names, or a
 * table outside either entity selection mean the difference may only reflect the capture scope.
 */
function scopeConfirms(before: Selection, after: Selection, table: string): boolean {
  if (before.kind !== after.kind) return false;
  if (before.kind === 'solution' && after.kind === 'solution' &&
      before.name.toLowerCase() !== after.name.toLowerCase()) return false;
  return selectionCovers(before, table) && selectionCovers(after, table);
}

/** A filter that constrains form names or activation states can move a form out of capture on its own. */
function constrainsNamesOrStates(filter: FormFilter | undefined): boolean {
  return !!filter && (!!filter.names?.length || !!filter.states?.length);
}

/** True when a table has at least one Main form, whose presence drives process-field capture. */
function capturesMainForms(forms: readonly Form[], table: string): boolean {
  return forms.some(form => form.table === table && form.kind === 'main');
}

function byKey<T, K>(items: readonly T[], identity: (item: T) => K): Map<K, T> {
  return new Map(items.map(item => [identity(item), item]));
}

function groups<T>(items: readonly T[], name: (item: T) => string | null): Map<string | null, T[]> {
  const result = new Map<string | null, T[]>();
  for (const item of items) {
    const key = name(item);
    const group = result.get(key);
    if (group) group.push(item);
    else result.set(key, [item]);
  }
  return result;
}

function property(emit: Emit, code: string, label: string, location: Location,
  before: SnapshotDiffValue | undefined, after: SnapshotDiffValue | undefined): void {
  if (before !== after) emit(code, breaking, location, `${label} changed.`, before, after);
}

function presence(emit: Emit, code: string, label: string, location: Location,
  before: SnapshotDiffValue | undefined, after: SnapshotDiffValue | undefined,
  impact: PresenceImpact = schemaImpact): void {
  if (before === undefined) emit(`${code}-added`, impact.added, location, `${label} was added.`, undefined, after);
  else emit(`${code}-removed`, impact.removed, location, `${label} was removed.`, before);
}

function captureChanged<T>(emit: Emit, code: string, label: string, location: Location,
  before: T | undefined, after: T | undefined, value: (input: T) => SnapshotDiffValue): boolean {
  if ((before === undefined) === (after === undefined)) return false;
  emit(`${code}-capture-changed`, info, location,
    `${label} ${before === undefined ? 'was not captured before' : 'is not captured after'}; changes cannot be confirmed.`,
    before === undefined ? undefined : value(before), after === undefined ? undefined : value(after));
  return true;
}

function members<K extends Key>(emit: Emit, code: string, label: string, location: Location,
  before: readonly K[] | undefined, after: readonly K[] | undefined,
  impact: PresenceImpact = schemaImpact): void {
  if (captureChanged(emit, code, label, location, before, after, input => keys(input))) return;
  const previous = new Set(before);
  const next = new Set(after);
  for (const key of keys(previous, next)) {
    if (previous.has(key) !== next.has(key)) {
      presence(emit, code, label, [...location, key], previous.has(key) ? key : undefined, next.has(key) ? key : undefined, impact);
    }
  }
}

function compareColumn(emit: Emit, location: Location, before: Attribute, after: Attribute): void {
  property(emit, 'column-type-changed', 'Column type', location, before.kind, after.kind);
  members(emit, 'choice-value', 'Choice value', [...location, 'options'], before.options, after.options);
  members(emit, 'lookup-target', 'Lookup target', [...location, 'targets'], before.targets, after.targets);

  // A removed or added numeric option already accounts for its label.
  const nextOptions = new Set(after.options);
  const commonOptions = new Set(before.options?.filter(value => nextOptions.has(value)));
  const labels = (attribute: Attribute) => attribute.optionLabels?.filter(entry => commonOptions.has(entry.value));
  const oldLabels = labels(before);
  const newLabels = labels(after);
  const labelLocation = [...location, 'optionLabels'];
  if (commonOptions.size && !captureChanged(emit, 'choice-label', 'Choice labels', labelLocation, oldLabels, newLabels,
    entries => [...entries].sort((a, b) => a.value - b.value).map(({ value, label }) => ({ value, label })))) {
    const previous = byKey(oldLabels ?? [], entry => entry.value);
    const next = byKey(newLabels ?? [], entry => entry.value);
    for (const value of keys(previous.keys(), next.keys())) {
      const left = previous.get(value)?.label;
      const right = next.get(value)?.label;
      const at = [...labelLocation, value];
      if (left === undefined || right === undefined) presence(emit, 'choice-label', 'Choice label', at, left, right);
      else property(emit, 'choice-label-changed', 'Choice label', at, left, right);
    }
  }

  const api = [...location, 'webApi'];
  if (!captureChanged(emit, 'web-api', 'Web API flags', api, before.webApi, after.webApi,
    ({ read, create, update }) => ({ read, create, update })) && before.webApi && after.webApi) {
    for (const operation of ['read', 'create', 'update'] as const) {
      const left = before.webApi[operation];
      const right = after.webApi[operation];
      if (left !== right) emit('web-api-flag-changed', right ? additive : breaking, [...api, operation],
        `Web API ${operation} was ${right ? 'enabled' : 'disabled'}.`, left, right);
    }
  }
}

function compareTable(emit: Emit, location: Location, before: Table, after: Table,
  options: { processFieldsInformational?: boolean } = {}): void {
  const previous = byKey(before.attributes, attribute => attribute.name);
  const next = byKey(after.attributes, attribute => attribute.name);
  for (const name of keys(previous.keys(), next.keys())) {
    const left = previous.get(name);
    const right = next.get(name);
    const at = [...location, 'attributes', name];
    if (left && right) compareColumn(emit, at, left, right);
    else presence(emit, 'column', 'Column', at, left?.kind, right?.kind);
  }
  // Process fields are captured from the Main forms of a table. When a filter (or scope) leaves
  // only one snapshot capturing Main forms, a change in process fields reflects capture, not schema.
  members(emit, 'process-field', 'Process field', [...location, 'processFields'], before.processFields, after.processFields,
    options.processFieldsInformational ? informationalImpact : schemaImpact);
}

function multiset<T>(items: readonly T[], describe: (item: T) => SnapshotDiffValue): SnapshotDiffValue[] {
  return items.map(describe).map(value => ({ value, key: JSON.stringify(value) }))
    .sort((a, b) => compare(a.key, b.key)).map(({ value }) => value);
}

function controlValue(control: Control): SnapshotDiffValue {
  return {
    name: control.name, attribute: control.attribute, classId: control.classId,
    ...(control.entityName === undefined ? {} : { entityName: control.entityName }),
    ...(control.quickViewControls === undefined ? {} : { quickViewControls: multiset(control.quickViewControls, controlValue) }),
  };
}

type Named = { name: string | null };

function lookupTransition(emit: Emit, code: string, label: string, at: Location, before: number, after: number): void {
  if (before === 1 && after > 1) emit(`${code}-lookup-lost`, breaking, at,
    `Duplicate names suppress the typed ${label} lookup.`, before, after);
  if (before > 1 && after === 1) emit(`${code}-lookup-restored`, additive, at,
    `The typed ${label} lookup is no longer suppressed by duplicate names.`, before, after);
}

function named<T extends Named>(emit: Emit, location: Location, code: string, label: string,
  before: readonly T[], after: readonly T[], describe: (item: T) => SnapshotDiffValue,
  matched: (at: Location, left: T, right: T) => void,
  options: { trackLookup?: boolean; onMembershipChange?: (name: string) => void } = {}): void {
  const previous = groups(before, item => item.name);
  const next = groups(after, item => item.name);
    // Keep unnamed groups distinct from named items, including in the report location.
  const names: (string | null)[] = keys([...previous.keys(), ...next.keys()].filter(key => key !== null));
  if (previous.has(null) || next.has(null)) names.push(null);
  for (const name of names) {
    const left = previous.get(name) ?? [];
    const right = next.get(name) ?? [];
    const at = [...location, name ?? -1];
    if (name === null || left.length > 1 || right.length > 1) {
      const oldValues = multiset(left, describe);
      const newValues = multiset(right, describe);
      if (JSON.stringify(oldValues) === JSON.stringify(newValues)) continue;
      emit(`${code}-ambiguous`, info, at,
        `${label} ${name === null ? 'has no name' : 'has a duplicate name'}; individual items cannot be matched.`, oldValues, newValues);
      if (name !== null && options.trackLookup !== false) {
        lookupTransition(emit, code, label.toLowerCase(), at, left.length, right.length);
      }
    } else if (left.length && right.length) matched(at, left[0], right[0]);
    else {
      options.onMembershipChange?.(name);
      presence(emit, code, label, at, left[0] && describe(left[0]), right[0] && describe(right[0]));
    }
  }
}

function optionalControls(emit: Emit, at: Location, code: string, label: string,
  before: Control[] | undefined, after: Control[] | undefined): void {
  if (!captureChanged(emit, code, label, at, before, after, items => multiset(items, controlValue))) {
    named(emit, at, 'control', 'Control', before ?? [], after ?? [], controlValue,
      (location, left, right) => compareControl(emit, location, left, right));
  }
}

function compareControl(emit: Emit, at: Location, before: Control, after: Control): void {
  property(emit, 'control-type-changed', 'Control type', at, before.classId, after.classId);
  property(emit, 'control-binding-changed', 'Control binding', at, before.attribute, after.attribute);
  if (!captureChanged(emit, 'control-target', 'Control target', at, before.entityName, after.entityName, value => value)) {
    property(emit, 'control-target-changed', 'Control target', at, before.entityName, after.entityName);
  }
  optionalControls(emit, [...at, 'quickViewControls'], 'quick-view-controls', 'Quick view controls',
    before.quickViewControls, after.quickViewControls);
}

function compareForm(emit: Emit, at: Location, before: Form, after: Form): void {
  property(emit, 'form-name-changed', 'Form name', at, before.name, after.name);
  property(emit, 'form-kind-changed', 'Form kind', at, before.kind, after.kind);
  property(emit, 'form-table-changed', 'Form table', at, before.table, after.table);

  const sectionValue = (section: Form['tabs'][number]['sections'][number]) => ({
    name: section.name, controls: multiset(section.controls, controlValue),
  });
  const tabValue = (tab: Form['tabs'][number]) => ({ name: tab.name, sections: multiset(tab.sections, sectionValue) });
  const bodyControls = (form: Form) => form.tabs.flatMap(tab => tab.sections.flatMap(section => section.controls));
  const oldBody = bodyControls(before);
  const newBody = bodyControls(after);
  const oldControls = [...oldBody, ...(before.header ?? [])];
  const newControls = [...newBody, ...(after.header ?? [])];
  const previous = groups(oldControls, control => control.name);
  const next = groups(newControls, control => control.name);
  const headerCaptureChanged = (before.header === undefined) !== (after.header === undefined);

  // Preserve form-wide comparisons when layout parents cannot be matched. Do not repeat
  // a control change already covered by an unambiguous header or section comparison.
  const scopedMembership = new Set<string>();
  const scopedMatches = new Set<string>();
  const compareScopedControls = (scope: Location, left: Control[], right: Control[], trackLookup = true) => {
    named(emit, scope, 'control', 'Control', left, right, controlValue, (location, a, b) => {
      scopedMatches.add(a.name);
      compareControl(emit, location, a, b);
    }, { trackLookup, onMembershipChange: name => scopedMembership.add(name) });
  };
  named(emit, [...at, 'tabs'], 'tab', 'Tab', before.tabs, after.tabs, tabValue, (tab, left, right) => {
    named(emit, [...tab, 'sections'], 'section', 'Section', left.sections, right.sections, sectionValue, (section, a, b) => {
      compareScopedControls([...section, 'controls'], a.controls, b.controls);
    });
  });
  const header = [...at, 'header'];
  if (!captureChanged(emit, 'header-controls', 'Header controls', header, before.header, after.header,
    items => multiset(items, controlValue))) {
    compareScopedControls(header, before.header ?? [], after.header ?? [], false);
  }

  const bindings = (controls: Control[]) => new Set(controls.flatMap(control => control.attribute ?? []));
  const oldBindings = bindings(oldControls);
  const newBindings = bindings(newControls);
  const oldBodyBindings = bindings(oldBody);
  const newBodyBindings = bindings(newBody);
  for (const name of keys(oldBindings, newBindings)) {
    if (oldBindings.has(name) === newBindings.has(name)) continue;
    const location = [...at, 'attributes', name];
    const left = oldBindings.has(name) ? name : undefined;
    const right = newBindings.has(name) ? name : undefined;
    if (headerCaptureChanged && (left === undefined ? before.header : after.header) === undefined) {
      if ((left === undefined ? newBodyBindings : oldBodyBindings).has(name)) {
        emit('form-attribute-capture-unconfirmed', info, location,
          'Form attribute change cannot be confirmed without header control metadata.', left, right);
      }
    } else presence(emit, 'form-attribute', 'Form attribute', location, left, right);
  }

  for (const name of keys(oldControls.map(control => control.name), newControls.map(control => control.name))) {
    const left = previous.get(name) ?? [];
    const right = next.get(name) ?? [];
    const location = [...at, 'controls', name];
    if ((left.length === 0) !== (right.length === 0) && !scopedMembership.has(name)) {
      const oldValue = left.length ? multiset(left, controlValue) : undefined;
      const newValue = right.length ? multiset(right, controlValue) : undefined;
      if (headerCaptureChanged && (left.length ? after.header : before.header) === undefined) {
        if ((left.length ? left : right).some(control => !(left.length ? before.header : after.header)?.includes(control))) {
          emit('control-capture-unconfirmed', info, location,
            'Form control change cannot be confirmed without header control metadata.', oldValue, newValue);
        }
      } else presence(emit, 'control', 'Form control', location, oldValue, newValue);
    } else if (left.length === 1 && right.length === 1 && !scopedMatches.has(name) &&
      (!headerCaptureChanged || (oldBody.includes(left[0]) && newBody.includes(right[0])))) {
      compareControl(emit, location, left[0], right[0]);
    } else if (left.length && right.length && !headerCaptureChanged) {
      lookupTransition(emit, 'control', 'form control', location, left.length, right.length);
    }
  }
}

/** Compare the captured surfaces of two snapshots without assuming missing optional metadata is empty. */
export function diffSnapshots(before: Snapshot, after: Snapshot): SnapshotDiffReport {
  const report: SnapshotDiffReport = {
    version: 1, changes: [], diagnostics: [], summary: { potentiallyBreaking: 0, additive: 0, informational: 0 },
  };
  if (before.source.environment !== after.source.environment) {
    report.diagnostics.push(`Comparing snapshots from different environments: before ${before.source.environment}; after ${after.source.environment}.`);
  }
  if (scopesDiffer(before.source.selection, after.source.selection)) {
    report.diagnostics.push(`Comparing snapshots with different capture scopes: before ${describeScope(before.source.selection)}; after ${describeScope(after.source.selection)}. Only the shared scope is compared; differences outside it are reported as informational.`);
  }
  const filtersEqual = formFiltersEqual(before.source.formFilter, after.source.formFilter);
  if (!filtersEqual) {
    report.diagnostics.push(`Comparing snapshots with different form filters: before ${describeFormFilter(before.source.formFilter)}; after ${describeFormFilter(after.source.formFilter)}. Only forms captured by both filters are compared; one-sided forms are reported as informational.`);
  }
  // Filters that select by name or state, even when identical, can move a form out of capture because a
  // rename or an activation change alters how a filter matches it; those one-sided forms stay informational.
  const filterUnconfirmed = !filtersEqual ||
    constrainsNamesOrStates(before.source.formFilter) || constrainsNamesOrStates(after.source.formFilter);
  const emit: Emit = (code, impact, location, message, left, right) => {
    report.changes.push({ code, impact, location, message,
      ...(left === undefined ? {} : { before: left }), ...(right === undefined ? {} : { after: right }) });
    report.summary[impact === breaking ? 'potentiallyBreaking' : impact]++;
  };

  const oldForms = byKey(before.forms, form => form.id.toLowerCase());
  const newForms = byKey(after.forms, form => form.id.toLowerCase());
  for (const id of keys(oldForms.keys(), newForms.keys())) {
    const left = oldForms.get(id);
    const right = newForms.get(id);
    const describe = (form?: Form) => form && ({ name: form.name, table: form.table, kind: form.kind });
    if (left && right) compareForm(emit, ['forms', id], left, right);
    else if (filterUnconfirmed) {
      emit('form-filter-unconfirmed', info, ['forms', id],
        `Form is captured only ${left ? 'before' : 'after'}; the form filter can move a form out of capture without deleting it, so this may reflect the filter rather than a Dataverse change.`,
        describe(left), describe(right));
    } else if (scopeConfirms(before.source.selection, after.source.selection, (left ?? right)!.table)) {
      presence(emit, 'form', 'Form', ['forms', id], describe(left), describe(right));
    } else {
      emit('form-scope-unconfirmed', info, ['forms', id],
        `Form is captured only ${left ? 'before' : 'after'}; the capture scopes differ, so this may reflect the selection rather than a Dataverse change.`,
        describe(left), describe(right));
    }
  }

  const oldTables = byKey(before.tables, table => table.name);
  const newTables = byKey(after.tables, table => table.name);
  const newFormTables = new Set(after.forms.map(form => form.table));
  for (const name of keys(oldTables.keys(), newTables.keys())) {
    const left = oldTables.get(name);
    const right = newTables.get(name);
    const at = ['tables', name];
    if (left && right) {
      const processFieldsInformational =
        capturesMainForms(before.forms, name) !== capturesMainForms(after.forms, name);
      compareTable(emit, at, left, right, { processFieldsInformational });
    }
    else if (right && !filterUnconfirmed && newFormTables.has(name) &&
      scopeConfirms(before.source.selection, after.source.selection, name)) emit('table-added', additive, at,
      'Table is now captured with a supported form.', undefined, name);
    // --web-api can add tables independently of form capture, and losing the last
    // supported form can remove a table from capture without deleting it in Dataverse.
    else emit('table-capture-unconfirmed', info, at,
      `Table is captured only ${left ? 'before' : 'after'}; the snapshots do not establish that it was added or removed in Dataverse.`,
      left?.name, right?.name);
  }
  return report;
}
