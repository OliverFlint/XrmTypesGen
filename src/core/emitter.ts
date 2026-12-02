import { compare, type Control, type Form, type Snapshot } from './model';

export type DeclarationFile = { path: string; content: string; symbol: string; formId: string };
export type DeclarationPlan = { files: DeclarationFile[]; diagnostics: string[] };

const reservedWords = new Set([
  'arguments', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'eval', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements', 'import', 'in',
  'instanceof', 'interface', 'let', 'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'static', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
]);
const windowsReserved = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function symbolName(name: string): string {
  const clean = name.replace(/[^a-z0-9_]/gi, '') || 'Form';
  return /^[0-9]/.test(clean) || reservedWords.has(clean) ? `_${clean}` : clean;
}

function fileName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/ /g, '').replace(/\.+$/, '') || 'Form';
  return windowsReserved.test(clean) ? `_${clean}` : clean;
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function fileStem(form: Form): string {
  const name = fileName(form.name);
  if (utf8Length(name) <= 180) return name;
  let prefix = '';
  for (const character of name) {
    if (utf8Length(prefix + character) > 140) break;
    prefix += character;
  }
  return `${prefix}_${form.id.replace(/-/g, '')}`;
}

function collidingKeys(values: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const collisions = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) collisions.add(value);
    seen.add(value);
  }
  return collisions;
}

function formNames(forms: readonly Form[]): { form: Form; path: string; namespace: string }[] {
  const names = forms.map((form) => ({
    form,
    directory: `Xrm/Forms/${fileName(form.table)}/${form.kind}`,
    namespacePrefix: `Ext.Forms.${symbolName(form.table)}.${form.kind}`,
    stem: fileStem(form),
    symbol: symbolName(form.name),
  }));
  const pathKey = (name: typeof names[number]) => `${name.directory}/${name.stem}`.normalize('NFC').toLowerCase();
  const symbolKey = (name: typeof names[number]) => `${name.namespacePrefix}.${name.symbol}`;
  const paths = collidingKeys(names.map(pathKey));
  const symbols = collidingKeys(names.map(symbolKey));
  const result = names.map((name) => {
    const suffix = paths.has(pathKey(name)) || symbols.has(symbolKey(name)) ? `_${name.form.id.replace(/-/g, '')}` : '';
    return { form: name.form, path: `${name.directory}/${name.stem}${suffix}.d.ts`, namespace: `${name.namespacePrefix}.${name.symbol}${suffix}` };
  });
  if (collidingKeys(result.map((item) => item.path.normalize('NFC').toLowerCase())).size ||
      collidingKeys(result.map((item) => item.namespace)).size) {
    throw new Error('Form output names still collide after applying form ID suffixes.');
  }
  return result.sort((left, right) => compare(left.path, right.path));
}

type AttributeType = readonly [attribute: string, control: string];
const stringType: AttributeType = ['StringAttribute', 'StringControl'];
const numberType: AttributeType = ['NumberAttribute', 'NumberControl'];
const lookupType: AttributeType = ['LookupAttribute', 'LookupControl'];
const choiceType: AttributeType = ['OptionSetAttribute', 'OptionSetControl'];
const metadataTypes = new Map<string, AttributeType>([
  ['String', stringType], ['Memo', stringType], ['DateTime', ['DateAttribute', 'DateControl']],
  ['Lookup', lookupType], ['Customer', lookupType], ['Owner', lookupType], ['PartyList', lookupType],
  ['Money', numberType], ['BigInt', numberType], ['Decimal', numberType], ['Double', numberType], ['Integer', numberType],
  ['Boolean', ['BooleanAttribute', 'BooleanControl']], ['Picklist', choiceType], ['State', choiceType], ['Status', choiceType],
  ['MultiSelectPicklistType', ['MultiSelectOptionSetAttribute', 'MultiSelectOptionSetControl']],
]);
const classTypes = new Map([
  ['e7a81278-8635-4d9e-8d4d-59480b391c5b', 'GridControl'],
  ['69af7dca-2e3b-4ee7-9201-0da731dd2413', 'QuickFormControl'],
  ['fd2a7985-3187-444e-908d-6624b21f69c0', 'FramedControl'],
  ['9fdf5f91-88b1-47f4-ad53-c11efc01a01d', 'IframeControl'],
  ['587cdf98-c1d5-4bde-8473-14a0bc7644a7', 'IframeControl'],
]);

// Native control classes observed in the v1 fixtures or recorded in its class ID reference.
const boundClasses = new Map<string, readonly string[]>([
  ['4273edbd-ac1d-40d3-9fb2-095c621b552d', ['StringControl']],
  ['ada2203e-b4cd-49be-9ddf-234642b43b52', ['StringControl']],
  ['e0dece4b-6fc8-4a8f-a065-082708572369', ['StringControl']],
  ['8c10015a-b339-4982-9474-95afac93c372', ['StringControl']],
  ['71716b6c-711e-476c-8ab8-5d11542bfb47', ['StringControl']],
  ['270bd3db-d9af-4782-9025-509e298dec0a', ['LookupControl']],
  ['cbfb742c-14e7-4a17-96bb-1a13f7f64aa2', ['LookupControl']],
  ['5b773807-9fb2-42db-97c3-7a91eff8adff', ['DateControl']],
  ['3ef39988-22bb-4f0b-bbbe-64b5a3748aee', ['OptionSetControl']],
  ['5d68b988-0661-4db2-8597-dd51f98ced69', ['OptionSetControl']],
  ['4aa28ab7-9c13-4f57-a73d-ad894d048b5f', ['MultiSelectOptionSetControl']],
  ['67fac785-cd58-4f9f-abb3-4b7ddc6ed5ed', ['BooleanControl', 'OptionSetControl']],
  ['b0c6723a-8503-4fd7-bb28-c8a06ac933c2', ['BooleanControl']],
  ['533b9e00-756b-4315-95a0-dc888637ac78', ['NumberControl']],
  ['c3efe0c3-0ec6-42be-8349-cbd9079dfd8e', ['NumberControl']],
  ['0d2c745a-8407-4746-9caf-5dc0eeaabfed', ['NumberControl']],
  ['c6d124ca-7eda-4a60-aea9-7fb8d3186d08', ['NumberControl']],
  ['aa987274-ce4e-4271-a803-66164311a958', ['NumberControl']],
]);

function literal(value: string): string {
  return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

type Lookup = readonly [key: string, type: string];

function overloads(name: string, items: readonly Lookup[], base: string): string[] {
  if (items.length === 0) return [];
  return [`${name}: {`, ...items.map(([key, type]) => `  (name: ${literal(key)}): ${type};`), `} & ${base};`];
}

function collection(alias: string, item: string, entries: readonly Lookup[]): string[] {
  const base = `Xrm.Collection.ItemCollection<${item}>`;
  if (entries.length === 0) return [`type ${alias} = ${base};`];
  return [`type ${alias} = {`, ...overloads('get', entries, `${base}['get']`).map((line) => `  ${line}`), `} & ${base};`];
}

function uniqueLookups(entries: readonly Lookup[], describe: (key: string) => void): Lookup[] {
  const duplicates = collidingKeys(entries.map(([key]) => key));
  for (const key of [...duplicates].sort(compare)) describe(key);
  return entries.filter(([key]) => !duplicates.has(key)).sort(([left], [right]) => compare(left, right));
}

function declaration(
  form: Form,
  namespace: string,
  tableAttributes: ReadonlyMap<string, string>,
  diagnostics: Set<string>,
): string {
  const warn = (message: string) => diagnostics.add(`Form ${form.id}: ${message}`);
  const controlType = (control: Control): string => {
    const classType = control.classId && classTypes.get(control.classId);
    if (classType) return `Xrm.Controls.${classType}`;
    const expectedTypes = control.classId && boundClasses.get(control.classId);
    const metadata = control.attribute && tableAttributes.get(control.attribute);
    const type = metadata && metadataTypes.get(metadata);
    if (type && expectedTypes && expectedTypes.includes(type[1])) return `Xrm.Controls.${type[1]}`;
    warn(`control ${literal(control.name)} uses the base control type.`);
    return 'Xrm.Controls.Control | null';
  };
  const controls = form.tabs.flatMap((tab) => tab.sections.flatMap((section) => section.controls));
  const attributeNames = new Set(controls.flatMap((control) => control.attribute ? [control.attribute] : []));
  const attributes: Lookup[] = [...attributeNames].sort(compare).map((name) => {
    const kind = tableAttributes.get(name);
    const type = kind && metadataTypes.get(kind);
    if (!type) warn(`attribute ${literal(name)} uses the base attribute type.`);
    return [name, `Xrm.Attributes.${type ? type[0] : 'Attribute | null'}`];
  });
  const controlLookups = (items: readonly Control[], scope: string) => uniqueLookups(
    items.map((control) => [control.name, controlType(control)]),
    (key) => warn(`duplicate control ${literal(key)} in ${scope}; uses the base lookup.`),
  );
  const allControls = controlLookups(controls, 'form');
  const tabs: Lookup[] = [];
  const nested: string[] = [];
  form.tabs.forEach((tab, tabIndex) => {
    if (tab.name === null) {
      warn(`tab at index ${tabIndex} has no name; no named tab lookup was generated.`);
      return;
    }
    const tabName = tab.name;
    const tabAlias = `Tab_${tabIndex}`;
    const sections: Lookup[] = [];
    tabs.push([tab.name, tabAlias]);
    nested.push(`type ${tabAlias} = { sections: ${tabAlias}_Sections } & Xrm.Controls.Tab;`);
    tab.sections.forEach((section, sectionIndex) => {
      if (section.name === null) {
        warn(`section at index ${sectionIndex} in tab ${literal(tabName)} has no name; no named section lookup was generated.`);
        return;
      }
      const alias = `${tabAlias}_Section_${sectionIndex}`;
      sections.push([section.name, alias]);
      nested.push(`type ${alias} = { controls: ${alias}_Controls } & Xrm.Controls.Section;`);
      const scope = `tab ${literal(tabName)}, section ${literal(section.name)}`;
      nested.push(...collection(`${alias}_Controls`, 'Xrm.Controls.Control', controlLookups(section.controls, scope)));
    });
    nested.push(...collection(`${tabAlias}_Sections`, 'Xrm.Controls.Section', uniqueLookups(sections,
      (key) => warn(`duplicate section ${literal(key)} in tab ${literal(tabName)}; uses the base lookup.`))));
  });
  const tabLookups = uniqueLookups(tabs, (key) => warn(`duplicate tab ${literal(key)}; uses the base lookup.`));
  const contents = [
    'type Form = {',
    ...overloads('getAttribute', attributes, "Xrm.FormContext['getAttribute']").map((line) => `  ${line}`),
    ...overloads('getControl', allControls, "Xrm.FormContext['getControl']").map((line) => `  ${line}`),
    '  data: { attributes: Attributes } & Xrm.Data;',
    '  ui: { tabs: Tabs; controls: Controls } & Xrm.Ui;',
    '} & Xrm.FormContext;',
    ...collection('Attributes', 'Xrm.Attributes.Attribute', attributes),
    ...collection('Controls', 'Xrm.Controls.Control', allControls),
    ...collection('Tabs', 'Xrm.Controls.Tab', tabLookups),
    ...nested,
  ];
  return [
    '// Generated by XrmTypesGen.',
    `declare namespace Xrm.${namespace} {`,
    ...contents.map((line) => `  ${line}`),
    '}',
    '',
  ].join('\n');
}

export function planDeclarations(snapshot: Snapshot): DeclarationPlan {
  const diagnostics = new Set<string>();
  const tables = new Map(snapshot.tables.map((table) => [table.name,
    new Map(table.attributes.map(({ name, kind }) => [name, kind]))]));
  const files = formNames(snapshot.forms).map(({ form, path, namespace }) => {
    const table = tables.get(form.table);
    if (!table) throw new Error(`Attribute metadata is missing for table ${form.table}.`);
    const symbol = `Xrm.${namespace}.Form`;
    const legacyPath = `Xrm/Forms/${form.table}/${form.kind}/${form.name.replace(/ /g, '')}.d.ts`;
    const legacySymbol = `Xrm.Ext.Forms.${form.table}.${form.kind}.${symbolName(form.name)}.Form`;
    if (path !== legacyPath || symbol !== legacySymbol) {
      diagnostics.add(`Form ${form.id}: generated as ${path} (${symbol}).`);
    }
    return { path, symbol, formId: form.id, content: declaration(form, namespace, table, diagnostics) };
  });
  return { files, diagnostics: [...diagnostics].sort(compare) };
}
