import { choiceMetadataTypes, compare, lookupKinds, quickViewClasses, type Attribute, type Control, type Form, type Snapshot } from './model';
import { webApiQuery } from './web-api-query';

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
  ...quickViewClasses.map(id => [id, 'QuickFormControl'] as const),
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

function nameTypes(name: string, values: readonly string[]): string[] {
  return [values.length ? `type ${name} = ${values.map(literal).join(' | ')};` : `type ${name} = never;`];
}

function sectionNameTypes(entries: readonly (readonly [string, readonly string[]])[]): string[] {
  if (!entries.length) return ['type SectionName<Tab extends TabName> = never;'];
  return [
    'type SectionName<Tab extends TabName> = {',
    ...entries.map(([tab, sections]) =>
      `  ${literal(tab)}: ${sections.length ? sections.map(literal).join(' | ') : 'never'};`),
    '}[Tab];',
  ];
}

function uniqueLookups(entries: readonly Lookup[], describe: (key: string) => void): Lookup[] {
  const duplicates = collidingKeys(entries.map(([key]) => key));
  for (const key of [...duplicates].sort(compare)) describe(key);
  return entries.filter(([key]) => !duplicates.has(key)).sort(([left], [right]) => compare(left, right));
}

function choiceValues(attribute: Attribute): string | undefined {
  if (!choiceMetadataTypes.has(attribute.kind) || !attribute.options?.length) return undefined;
  return attribute.options.join(' | ');
}

function lookupTargets(attribute: Attribute): string | undefined {
  if (!lookupKinds.has(attribute.kind) || !attribute.targets?.length) return undefined;
  return attribute.targets.map(literal).join(' | ');
}

const typedLookup = [
  'type LookupValue<Target extends string> = Xrm.LookupValue & { entityType: Target };',
  'type LookupAttribute<Target extends string> = Omit<Xrm.Attributes.LookupAttribute, "getValue" | "setValue"> & {',
  '  getValue(): LookupValue<Target>[] | null;',
  '  setValue(value: LookupValue<Target>[] | null): void;',
  '};',
  'type LookupControl<Target extends string> = Omit<Xrm.Controls.LookupControl,',
  '  "getAttribute" | "getEntityTypes" | "setEntityTypes" | "addCustomFilter" | "addCustomView"> & {',
  '  getAttribute(): LookupAttribute<Target>;',
  '  getEntityTypes(): Target[];',
  '  setEntityTypes(entityLogicalNames: Target[]): void;',
  '  addCustomFilter(filter: string, entityLogicalName?: Target): void;',
  '  addCustomView(viewId: string, entityName: Target, viewDisplayName: string, fetchXml: string, layoutXml: string, isDefault: boolean): void;',
  '};',
];

function declaration(
  form: Form,
  namespace: string,
  tableAttributes: ReadonlyMap<string, Attribute>,
  diagnostics: Set<string>,
  processFields: readonly string[],
): string {
  const warn = (message: string) => diagnostics.add(`Form ${form.id}: ${message}`);
  const processControls = new Set<Control>(form.kind === 'main' ? processFields
    .filter(name => tableAttributes.has(name))
    .map(attribute => ({ name: `header_process_${attribute}`, attribute, classId: null })) : []);
  const controls = [
    ...form.tabs.flatMap((tab) => tab.sections.flatMap((section) => section.controls)),
    ...(form.header ?? []),
    ...processControls,
  ];
  const formAttributes = new Set(controls.filter(control => !processControls.has(control)).map(control => control.attribute));
  const byAttribute = new Map<string, Control[]>();
  for (const control of controls) {
    if (!control.attribute) continue;
    const bound = byAttribute.get(control.attribute) ?? [];
    bound.push(control);
    byAttribute.set(control.attribute, bound);
  }
  const attributeAliases = new Map([...byAttribute.keys()].sort(compare).map((name, index) => [name, `Attribute_${index}`]));
  const quickViews = new Map<Control, string>();
  const nested: string[] = [];
  for (const control of controls) {
    if (!control.classId || classTypes.get(control.classId) !== 'QuickFormControl') continue;
    const base = 'Xrm.Controls.QuickFormControl';
    const entries = uniqueLookups((control.quickViewControls ?? []).map(child => {
      const native = child.classId && classTypes.get(child.classId);
      const bound = child.attribute && child.classId && boundClasses.get(child.classId);
      const childType = native || (bound && bound.length === 1 ? bound[0] : undefined);
      return [child.name, `${childType ? `Xrm.Controls.${childType}` : 'Xrm.Controls.Control'} | null`];
    }), key => warn(`duplicate constituent control ${literal(key)} in ${literal(control.name)}; uses the base lookup.`));
    if (!entries.length) {
      quickViews.set(control, base);
      continue;
    }
    const alias = `QuickView_${quickViews.size}`;
    quickViews.set(control, alias);
    nested.push(`type ${alias} = {`,
      ...overloads('getControl', entries, `${base}['getControl']`).map(line => `  ${line}`),
      `} & ${base};`);
  }
  const baseControl = (control: Control): string | undefined => {
    const metadata = control.attribute && tableAttributes.get(control.attribute);
    const type = metadata && metadataTypes.get(metadata.kind);
    const expected = control.classId && boundClasses.get(control.classId);
    return type && (processControls.has(control) || expected && expected.includes(type[1]))
      ? `Xrm.Controls.${type[1]}` : undefined;
  };
  const controlType = (control: Control): string => {
    const quickView = quickViews.get(control);
    if (quickView) return quickView;
    const classType = control.classId && classTypes.get(control.classId);
    if (classType === 'GridControl' && control.entityName) {
      return `{ getEntityName(): ${literal(control.entityName)} } & Omit<Xrm.Controls.GridControl, "getEntityName">`;
    }
    if (classType) return `Xrm.Controls.${classType}`;
    const metadata = control.attribute && tableAttributes.get(control.attribute);
    const base = baseControl(control);
    if (metadata && base) {
      const targets = lookupTargets(metadata);
      const specialized = targets ? `LookupControl<${targets}>` : base;
      const typed = `({ getAttribute(): ${attributeAliases.get(metadata.name)} } & ${specialized})`;
      return processControls.has(control) ? `${typed} | null` : typed;
    }
    warn(`control ${literal(control.name)} uses the base control type.`);
    return 'Xrm.Controls.Control | null';
  };
  let hasTypedLookup = false;
  const attributes: Lookup[] = [...attributeAliases].map(([name, alias]): Lookup => {
    const metadata = tableAttributes.get(name);
    const type = metadata && metadataTypes.get(metadata.kind);
    if (!type) {
      warn(`attribute ${literal(name)} uses the base attribute type.`);
      return [name, 'Xrm.Attributes.Attribute | null'];
    }
    const targets = metadata && lookupTargets(metadata);
    if (targets) hasTypedLookup = true;
    const values = metadata && choiceValues(metadata);
    const base = targets ? `LookupAttribute<${targets}>` : `Xrm.Attributes.${type[0]}${values ? `<${values}>` : ''}`;
    const bound = byAttribute.get(name)!;
    const entries = uniqueLookups(bound.map(control => [control.name, baseControl(control) ? controlType(control) : '']),
      key => warn(`duplicate control ${literal(key)} for attribute ${literal(name)}; uses the base lookup.`))
      .filter(([, type]) => type);
    const baseCollection = `${base}['controls']`;
    nested.push(`type ${alias} = {`, '  controls: {',
      ...overloads('get', entries, `${baseCollection}['get']`).map(line => `    ${line}`),
      `  } & ${baseCollection};`, `} & ${base};`);
    return [name, alias];
  }).filter(([name]) => formAttributes.has(name));
  const controlLookups = (items: readonly Control[], scope: string) => uniqueLookups(
    items.map((control) => [control.name, controlType(control)]),
    (key) => warn(`duplicate control ${literal(key)} in ${scope}; uses the base lookup.`),
  );
  const allControls = controlLookups(controls, 'form');
  const tabs: Lookup[] = [];
  const sectionNames = new Map<string, string[]>();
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
    const tabSections = uniqueLookups(sections,
      (key) => warn(`duplicate section ${literal(key)} in tab ${literal(tabName)}; uses the base lookup.`));
    nested.push(...collection(`${tabAlias}_Sections`, 'Xrm.Controls.Section', tabSections));
    sectionNames.set(tabName, tabSections.map(([name]) => name));
  });
  const tabLookups = uniqueLookups(tabs, (key) => warn(`duplicate tab ${literal(key)}; uses the base lookup.`));
  const tabNames = tabLookups.map(([name]) => name);
  const sectionEntries = tabNames.map((name) => [name, sectionNames.get(name) ?? []] as const);
  const contents = [
    'type Form = {',
    ...overloads('getAttribute', attributes, "Xrm.FormContext['getAttribute']").map((line) => `  ${line}`),
    ...overloads('getControl', allControls, "Xrm.FormContext['getControl']").map((line) => `  ${line}`),
    '  data: { attributes: Attributes; entity: { attributes: Attributes } & Xrm.Entity } & Xrm.Data;',
    '  ui: { tabs: Tabs; controls: Controls; quickForms: QuickForms } & Xrm.Ui;',
    '} & Xrm.FormContext;',
    ...collection('Attributes', 'Xrm.Attributes.Attribute', attributes),
    ...collection('Controls', 'Xrm.Controls.Control', allControls),
    ...collection('Tabs', 'Xrm.Controls.Tab', tabLookups),
    ...collection('QuickForms', 'Xrm.Controls.QuickFormControl', uniqueLookups(
      [...quickViews].map(([control, type]) => [control.name, type]),
      key => warn(`duplicate quick-view control ${literal(key)}; uses the base lookup.`),
    )),
    ...nameTypes('AttributeName', attributes.map(([name]) => name)),
    ...nameTypes('ControlName', allControls.map(([name]) => name)),
    ...nameTypes('TabName', tabNames),
    ...sectionNameTypes(sectionEntries),
    ...(hasTypedLookup ? typedLookup : []),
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

function choiceModule(snapshot: Snapshot): string | undefined {
  const tables = snapshot.tables.flatMap(table => {
    const attributes = table.attributes.flatMap(attribute => {
      if (!choiceMetadataTypes.has(attribute.kind) || !attribute.optionLabels?.length) return [];
      const used = new Set<string>();
      const entries = attribute.optionLabels.map(({ label, value }) => {
        const words = label.normalize('NFKD').replace(/\p{Mark}/gu, '').match(/[a-z0-9]+/gi);
        const stem = words?.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('') || 'Option';
        const base = /^\d/.test(stem) ? `Option${stem}` : stem;
        let key = base;
        for (let index = 2; used.has(key); index++) key = `${base}_${index}`;
        used.add(key);
        return `      ${literal(key)}: ${value},`;
      });
      return [`    ${literal(attribute.name)}: {`, ...entries, '    },'];
    });
    return attributes.length ? [`  ${literal(table.name)}: {`, ...attributes, '  },'] : [];
  });
  return tables.length ? ['// Generated by XrmTypesGen.', 'export const choices = {', ...tables, '} as const;', ''].join('\n') : undefined;
}

function webApiDeclaration(snapshot: Snapshot): string | undefined {
  const wireType = (attribute: Attribute) => {
    if (lookupKinds.has(attribute.kind) || attribute.kind === 'Uniqueidentifier' || attribute.kind === 'DateTime' ||
        attribute.kind === 'MultiSelectPicklistType') return 'string';
    const type = metadataTypes.get(attribute.kind);
    if (type === stringType) return 'string';
    if (type === numberType) return 'number';
    if (type === choiceType) return choiceValues(attribute) ?? 'number';
    if (attribute.kind === 'Boolean') return 'boolean';
    return undefined;
  };
  const tables = snapshot.tables.filter(table => table.attributes.some(attribute => attribute.webApi));
  if (!tables.length) return undefined;
  const mappings = (operation: 'read' | 'create' | 'update') => tables.flatMap(table => {
    const columns = table.attributes.flatMap(attribute => {
      const lookup = lookupKinds.has(attribute.kind);
      const type = wireType(attribute);
      if (!attribute.webApi?.[operation] || !type || (lookup && operation !== 'read')) return [];
      const name = lookup ? `_${attribute.name}_value` : attribute.name;
      return [`      ${literal(name)}?: ${type} | null;`];
    });
    return columns.length
      ? [`    ${literal(table.name)}: {`, ...columns, '    };']
      : [`    ${literal(table.name)}: ${operation === 'read' ? '{}' : 'Record<string, never>'};`];
  });
  return [
    '// Generated by XrmTypesGen.',
    'declare namespace Xrm.Ext.WebApi {',
    '  interface Records {', ...mappings('read'), '  }',
    '  interface CreateData {', ...mappings('create'), '  }',
    '  interface UpdateData {', ...mappings('update'), '  }',
    '  interface RetrieveMultipleResult<Row> {',
    '    entities: Row[];',
    '    nextLink?: string;',
    '  }',
    '  interface Client {',
    '    retrieveRecord<Table extends keyof Records>(table: Table, id: string, options?: string): Xrm.Async.PromiseLike<Records[Table]>;',
    '    retrieveMultipleRecords<Table extends keyof Records>(table: Table, options?: string, maxPageSize?: number): Xrm.Async.PromiseLike<RetrieveMultipleResult<Records[Table]>>;',
    '    deleteRecord<Table extends keyof Records>(table: Table, id: string): ReturnType<Xrm.WebApi["deleteRecord"]>;',
    '    createRecord<Table extends keyof CreateData>(table: Table, data: NoInfer<CreateData[Table]>): Xrm.Async.PromiseLike<Xrm.CreateResponse>;',
    '    updateRecord<Table extends keyof UpdateData>(table: Table, id: string, data: NoInfer<UpdateData[Table]>): Xrm.Async.PromiseLike<Xrm.UpdateResponse>;',
    '  }',
    '}', '',
  ].join('\n');
}

export function planDeclarations(snapshot: Snapshot, options: { webApi?: boolean } = {}): DeclarationPlan {
  const diagnostics = new Set<string>();
  const tables = new Map(snapshot.tables.map(table => [table.name, table]));
  const files = formNames(snapshot.forms).map(({ form, path, namespace }) => {
    const table = tables.get(form.table);
    if (!table) throw new Error(`Attribute metadata is missing for table ${form.table}.`);
    const symbol = `Xrm.${namespace}.Form`;
    const legacyPath = `Xrm/Forms/${form.table}/${form.kind}/${form.name.replace(/ /g, '')}.d.ts`;
    const legacySymbol = `Xrm.Ext.Forms.${form.table}.${form.kind}.${symbolName(form.name)}.Form`;
    if (path !== legacyPath || symbol !== legacySymbol) {
      diagnostics.add(`Form ${form.id}: generated as ${path} (${symbol}).`);
    }
    const attributes = new Map(table.attributes.map(attribute => [attribute.name, attribute]));
    return { path, symbol, formId: form.id, content: declaration(form, namespace, attributes, diagnostics, table.processFields ?? []) };
  });
  const owner = snapshot.forms[0]?.id ?? '';
  const choices = choiceModule(snapshot);
  if (choices) files.push({ path: 'Xrm/Choices.ts', symbol: 'choices', formId: owner, content: choices });
  if (options.webApi) {
    const content = webApiDeclaration(snapshot);
    if (content) {
      files.push({ path: 'Xrm/WebApi.d.ts', symbol: 'Xrm.Ext.WebApi.Client', formId: owner, content });
      files.push({ path: 'Xrm/WebApiQuery.ts', symbol: 'createQueryClient', formId: owner, content: webApiQuery });
    } else diagnostics.add('Web API declarations require column read and write metadata. Recapture this snapshot.');
  }
  return { files, diagnostics: [...diagnostics].sort(compare) };
}
