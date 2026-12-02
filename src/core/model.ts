export type Selection =
  | { kind: 'solution'; name: string }
  | { kind: 'entities'; names: string[] }
  | { kind: 'all' };

export type Source = { environment: string; selection: Selection };
export type Control = {
  name: string;
  attribute: string | null;
  classId: string | null;
  entityName?: string;
  quickViewControls?: Control[];
};
export type Section = { name: string | null; controls: Control[] };
export type Tab = { name: string | null; sections: Section[] };
export type Attribute = { name: string; kind: string; options?: number[]; targets?: string[] };
export const lookupKinds: ReadonlySet<unknown> = new Set(['Lookup', 'Customer', 'Owner', 'PartyList']);
export const choiceMetadataTypes = new Map([
  ['Picklist', 'PicklistAttributeMetadata'],
  ['MultiSelectPicklistType', 'MultiSelectPicklistAttributeMetadata'],
  ['State', 'StateAttributeMetadata'],
  ['Status', 'StatusAttributeMetadata'],
]);

export function attributeKind(row: Record<string, unknown>): unknown {
  const typeName = row.AttributeTypeName;
  if (row.AttributeType === 'Virtual' && typeName !== null && typeof typeName === 'object' &&
      'Value' in typeName && typeName.Value === 'MultiSelectPicklistType') {
    return typeName.Value;
  }
  return row.AttributeType;
}
export type Form = { id: string; table: string; kind: 'main' | 'quickcreate'; name: string; tabs: Tab[] };
export type Snapshot = {
  version: 1;
  source: Source;
  forms: Form[];
  tables: { name: string; attributes: Attribute[] }[];
};

export function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function invalid(path: string): never {
  throw new Error(`Invalid metadata at ${path}.`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(path);
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path);
  return value as unknown[];
}

function string(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path);
  return value;
}

function layoutName(value: unknown, path: string): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') invalid(path);
  return value.trim() ? value : null;
}

function logicalName(value: unknown, path: string): string {
  const name = string(value, path);
  if (!/^[a-z][a-z0-9_]*$/.test(name)) invalid(path);
  return name;
}

function identifier(value: unknown, path: string): string {
  const id = string(value, path).toLowerCase();
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) invalid(path);
  return id;
}

function readSource(input: unknown): Source {
  const source = record(input, 'source');
  let url: URL;
  try {
    url = new URL(string(source.environment, 'source.environment'));
  } catch {
    return invalid('source.environment');
  }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    invalid('source.environment');
  }
  const selection = record(source.selection, 'source.selection');
  switch (selection.kind) {
    case 'all':
      return { environment: url.origin, selection: { kind: 'all' } };
    case 'solution':
      return { environment: url.origin, selection: { kind: 'solution', name: string(selection.name, 'source.selection.name').trim() } };
    case 'entities': {
      const names = list(selection.names, 'source.selection.names').map((name) =>
        logicalName(string(name, 'source.selection.names').trim(), 'source.selection.names'));
      if (names.length === 0) invalid('source.selection.names');
      return { environment: url.origin, selection: { kind: 'entities', names: [...new Set(names)].sort(compare) } };
    }
    default:
      return invalid('source.selection.kind');
  }
}

function readControls(input: unknown, path: string): Control[] {
  return list(input, path).map((entry, index) => {
    const key = `${path}[${index}]`;
    const control = record(entry, key);
    return {
      name: string(control.name, `${key}.name`),
      attribute: control.attribute === null ? null : logicalName(control.attribute, `${key}.attribute`),
      classId: control.classId === null ? null : identifier(control.classId, `${key}.classId`),
      ...(control.entityName === undefined ? {} : { entityName: logicalName(control.entityName, `${key}.entityName`) }),
      ...(control.quickViewControls === undefined ? {} : {
        quickViewControls: readControls(control.quickViewControls, `${key}.quickViewControls`),
      }),
    };
  });
}

function readForm(input: unknown, path: string): Form {
  const form = record(input, path);
  const id = identifier(form.id, `${path}.id`);
  const key = `form ${id}`;
  if (form.kind !== 'main' && form.kind !== 'quickcreate') invalid(`${key}.kind`);
  return {
    id,
    table: logicalName(form.table, `${key}.table`),
    kind: form.kind,
    name: string(form.name, `${key}.name`),
    tabs: list(form.tabs, `${key}.tabs`).map((entry, tabIndex) => {
      const tabPath = `${key}.tabs[${tabIndex}]`;
      const tab = record(entry, tabPath);
      return {
        name: layoutName(tab.name, `${tabPath}.name`),
        sections: list(tab.sections, `${tabPath}.sections`).map((sectionEntry, sectionIndex) => {
          const sectionPath = `${tabPath}.sections[${sectionIndex}]`;
          const section = record(sectionEntry, sectionPath);
          return {
            name: layoutName(section.name, `${sectionPath}.name`),
            controls: readControls(section.controls, `${sectionPath}.controls`),
          };
        }),
      };
    }),
  };
}

function uniqueSorted<T>(items: T[], key: (item: T) => string, path: string): T[] {
  items.sort((left, right) => compare(key(left), key(right)));
  for (let index = 1; index < items.length; index++) {
    if (key(items[index - 1]) === key(items[index])) invalid(`${path} duplicate ${key(items[index])}`);
  }
  return items;
}

function validateSnapshot(input: unknown): Snapshot {
  const snapshot = record(input, 'snapshot');
  if (snapshot.version !== 1) throw new Error('Unsupported snapshot version. Expected version 1.');
  const source = readSource(snapshot.source);
  const forms = uniqueSorted(list(snapshot.forms, 'forms').map((form, index) => readForm(form, `forms[${index}]`)),
    (form) => form.id, 'forms');
  if (forms.length === 0) throw new Error('The selection has no supported forms.');
  const tables = uniqueSorted(list(snapshot.tables, 'tables').map((entry, index) => {
    const tablePath = `tables[${index}]`;
    const table = record(entry, tablePath);
    const name = logicalName(table.name, `${tablePath}.name`);
    const attributes = uniqueSorted(list(table.attributes, `table ${name}.attributes`).map((entry, index) => {
      const attributePath = `table ${name}.attributes[${index}]`;
      const attribute = record(entry, attributePath);
      const attributeName = logicalName(attribute.name, `${attributePath}.name`);
      const kind = string(attribute.kind, `${attributePath}.kind`);
      const normalized: Attribute = { name: attributeName, kind };
      if (attribute.targets !== undefined) {
        const targetPath = `${attributePath}.targets`;
        const targets = list(attribute.targets, targetPath).map((target, index) =>
          logicalName(target, `${targetPath}[${index}]`));
        normalized.targets = [...new Set(targets)].sort(compare);
      }
      if (attribute.options === undefined) return normalized;
      const optionPath = `${attributePath}.options`;
      const options = list(attribute.options, optionPath).map((value, index) => {
        if (typeof value !== 'number' || !Number.isSafeInteger(value)) invalid(`${optionPath}[${index}]`);
        return value;
      });
      return { ...normalized, options: [...new Set(options)].sort((left, right) => left - right) };
    }), (attribute) => attribute.name, `table ${name}.attributes`);
    return { name, attributes };
  }), (table) => table.name, 'tables');
  const selectedTables = new Set(forms.map((form) => form.table));
  if (tables.length !== selectedTables.size || tables.some((table) => !selectedTables.has(table.name))) {
    invalid('snapshot tables must match the form tables');
  }
  if (source.selection.kind === 'entities') {
    const names = new Set(source.selection.names);
    for (const table of selectedTables) {
      if (!names.has(table)) invalid(`form table ${table} outside the selection`);
    }
  }
  return { version: 1, source, forms, tables };
}

export function parseSnapshot(input: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('The snapshot is not valid JSON.');
  }
  return validateSnapshot(parsed);
}

export function serializeSnapshot(snapshot: Snapshot): string {
  return `${JSON.stringify(validateSnapshot(snapshot), null, 2)}\n`;
}

function children(parent: Record<string, unknown>, name: string, path: string): Record<string, unknown>[] {
  const key = `${path}.${name}`;
  const collection = record(parent[name], key);
  return list(collection.$values, key).map((entry, index) => record(entry, `${key}[${index}]`));
}

export const quickViewClasses = [
  '69af7dca-2e3b-4ee7-9201-0da731dd2413',
  '5c5600e0-1d6e-4205-a272-be80da87fd42',
] as const;
const quickViewClassIds: ReadonlySet<string> = new Set(quickViewClasses);

function formTabs(formJson: unknown, path: string, quickViews?: (ids: string[]) => Control[] | undefined): Tab[] {
  let form: Record<string, unknown>;
  try {
    form = record(JSON.parse(string(formJson, `${path}.formjson`)), `${path}.formjson`);
  } catch {
    throw new Error(`Invalid form JSON for ${path}.`);
  }
  return children(form, 'Tabs', path).map((tab, tabIndex) => {
    const tabPath = `${path}.Tabs[${tabIndex}]`;
    return {
      name: layoutName(tab.Name, `${tabPath}.Name`),
      sections: children(tab, 'Columns', tabPath).flatMap((column, columnIndex) => {
        const columnPath = `${tabPath}.Columns[${columnIndex}]`;
        return children(column, 'Sections', columnPath).map((section, sectionIndex) => {
          const sectionPath = `${columnPath}.Sections[${sectionIndex}]`;
          const controls = children(section, 'Rows', sectionPath).flatMap((row, rowIndex) => {
            const rowPath = `${sectionPath}.Rows[${rowIndex}]`;
            return children(row, 'Cells', rowPath).flatMap((cell, cellIndex) => {
              const controlPath = `${rowPath}.Cells[${cellIndex}].Control`;
              if (cell.Control == null) return [];
              const control = record(cell.Control, controlPath);
              if (control.Id == null || control.Id === '') return [];
              const parameters = control.Parameters == null ? [] : children(control, 'Parameters', controlPath);
              const target = parameters.find(parameter => parameter.Name === 'TargetEntityType')?.Value;
              const entityName = typeof target === 'string' && /^[a-z][a-z0-9_]*$/.test(target) ? target : undefined;
              const classId = control.ClassId == null || control.ClassId === '' ? null :
                identifier(string(control.ClassId, `${controlPath}.ClassId`).replace(/^\{(.*)\}$/, '$1'), `${controlPath}.ClassId`);
              const quickForms = parameters.find(parameter => parameter.Name === 'QuickForms')?.Value;
              const ids = classId && quickViewClassIds.has(classId) && typeof quickForms === 'string'
                ? [...quickForms.replace(/&lt;/g, '<').replace(/&gt;/g, '>').matchAll(/<QuickFormId\b[^>]*>\s*\{?([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\}?\s*<\/QuickFormId>/gi)]
                  .map(match => match[1].toLowerCase())
                : [];
              const quickViewControls = ids.length ? quickViews?.([...new Set(ids)]) : undefined;
              return [{
                name: string(control.Id, `${controlPath}.Id`),
                attribute: control.DataFieldName == null || control.DataFieldName === '' ? null :
                  logicalName(control.DataFieldName, `${controlPath}.DataFieldName`),
                classId,
                ...(entityName ? { entityName } : {}),
                ...(quickViewControls ? { quickViewControls } : {}),
              }];
            });
          });
          return { name: layoutName(section.Name, `${sectionPath}.Name`), controls };
        });
      }),
    };
  });
}

export function referencedQuickViewIds(rawForms: readonly unknown[]): string[] {
  const ids = new Set<string>();
  for (const entry of rawForms) {
    const form = record(entry, 'systemform');
    formTabs(form.formjson, `form ${form.formid}`, references => {
      for (const id of references) ids.add(id);
      return undefined;
    });
  }
  return [...ids].sort(compare);
}

export function normalizeMetadata(
  source: Source,
  rawForms: readonly unknown[],
  attributes: Readonly<Record<string, readonly unknown[]>>,
  rawQuickViews: readonly unknown[] = [],
): Snapshot {
  const quickViews = new Map(rawQuickViews.map(entry => {
    const form = record(entry, 'quick view form');
    const id = identifier(form.formid, 'quick view form ID');
    const controls = formTabs(form.formjson, `quick view form ${id}`)
      .flatMap(tab => tab.sections.flatMap(section => section.controls));
    return [id, controls];
  }));
  const forms = rawForms.map((entry, index) => {
    const form = record(entry, `systemforms[${index}]`);
    const id = identifier(form.formid, `systemforms[${index}].formid`);
    const path = `form ${id}`;
    if (form.type !== 2 && form.type !== 7) invalid(`${path}.type`);
    return {
      id,
      table: logicalName(form.objecttypecode, `${path}.objecttypecode`),
      kind: form.type === 2 ? 'main' : 'quickcreate',
      name: string(form.name, `${path}.name`),
      tabs: formTabs(form.formjson, path, ids => {
        if (ids.some(id => !quickViews.has(id))) return undefined;
        const layouts = ids.map(id => quickViews.get(id)!);
        return layouts[0].filter(control => layouts.every(layout =>
          layout.filter(candidate => candidate.name === control.name).length === 1 &&
          layout.some(candidate => candidate.name === control.name && candidate.classId === control.classId)));
      }),
    };
  });
  const tables = [...new Set(forms.map((form) => form.table))].map((name) => {
    const path = `table ${name}.attributes`;
    const rows = Object.hasOwn(attributes, name) ? attributes[name] : undefined;
    return { name, attributes: list(rows, path).map((entry, index) => {
      const row = record(entry, `${path}[${index}]`);
      const kind = attributeKind(row);
      const attribute = { name: row.LogicalName, kind };
      if (lookupKinds.has(kind) && row.Targets != null) return { ...attribute, targets: row.Targets };
      const optionSet = row.OptionSet;
      if (optionSet === null || typeof optionSet !== 'object' || !('Options' in optionSet)) {
        return attribute;
      }
      const options = list(optionSet.Options, `${path}[${index}].OptionSet.Options`).map((option, optionIndex) =>
        record(option, `${path}[${index}].OptionSet.Options[${optionIndex}]`).Value);
      return { name: row.LogicalName, kind, options };
    }) };
  });
  return validateSnapshot({ version: 1, source, forms, tables });
}
