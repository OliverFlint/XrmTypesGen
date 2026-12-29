import type { FormFilter, FormKind, Selection, Source } from '../../../src/core';
import {
  attributeKind, choiceMetadataTypes, formFilterMatches, formKindValues, formStateValues, isFormFilterEmpty,
  lookupKinds, normalizeFormFilter, referencedQuickViewIds,
} from '../../../src/core';

type QueryResult = { value: unknown[] };
type Connection = { id: string; url: string; name: string; environment: string };

export interface Host {
  getConnection(): Promise<Connection | null>;
  tableMetadata(table: string): Promise<unknown>;
  tableMetadataById?(id: string): Promise<unknown>;
  query(fetchXml: string): Promise<QueryResult>;
  tables?(): Promise<QueryResult>;
  attributes(table: string): Promise<QueryResult>;
  processStages?(objectTypeCode: number): Promise<QueryResult>;
  choiceOptions?(table: string, attribute: string, metadataType: string): Promise<unknown>;
  lookupMetadata?(table: string, attribute: string): Promise<{ Targets?: unknown }>;
}

const PAGE_SIZE = 250;
const MAX_PAGES = 100;
const REQUEST_TIMEOUT = 30_000;
const SUPPORTED_FORM_TYPES = [formKindValues.main, formKindValues.quickcreate];

export const environmentOrigin = (value: string) => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('The assigned connection must use a valid HTTPS Dataverse URL.');
  }
  return url.origin;
};

const xml = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[character]!);

export function parseSelection(kind: 'solution' | 'entities' | 'all', value: string): Selection {
  if (kind === 'all') return { kind: 'all' };
  const names = value.split(',').map(name => name.trim()).filter(Boolean);
  if (!names.length || names.some(name => !/^[a-z][a-z0-9_]*$/i.test(name))) {
    throw new Error('Enter valid Dataverse unique or logical names, using letters, numbers and underscores.');
  }
  if (kind === 'solution') {
    if (names.length !== 1) throw new Error('Choose one solution by its unique name.');
    return { kind, name: names[0] };
  }
  return { kind, names: [...new Set(names.map(name => name.toLowerCase()))].sort() };
}

// Quotes a shell token for the documented POSIX shell. Safe tokens are left
// bare; anything else is wrapped in single quotes, escaping embedded quotes.
function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildCliCommand(url: string, selection: Selection, formFilter?: FormFilter): string {
  const environment = environmentOrigin(url);
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(environment)) {
    throw new Error('The assigned connection URL cannot be used in a CLI command.');
  }
  const options: string[] = ['xrmtypesgen generate --url', environment, '--auth azure-cli'];
  if (selection.kind === 'all') {
    options.push('--all');
  } else {
    const option = selection.kind === 'solution' ? '--solution' : '--entities';
    const names = selection.kind === 'solution' ? [selection.name] : selection.names;
    if (names.length === 0 || names.some(name => !/^[a-z][a-z0-9_]*$/i.test(name))) {
      throw new Error('Select a valid solution or table scope.');
    }
    options.push(option, `"${names.join(',')}"`);
  }
  const filter = formFilter ? normalizeFormFilter(formFilter) : undefined;
  for (const type of filter?.types ?? []) options.push('--form-type', type);
  for (const state of filter?.states ?? []) options.push('--form-state', state);
  for (const name of filter?.names ?? []) options.push('--form-name', shellQuote(name));
  options.push('--out', 'types');
  return options.join(' ');
}

const property = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

// Maps a raw systemform row to the shared filter identity. Name globs are
// applied client-side because FetchXML cannot express the documented globs.
function formMatchesFilter(form: unknown, filter: FormFilter): boolean {
  const type = property(form, 'type');
  if (type !== 2 && type !== 7) return false;
  const kind: FormKind = type === 2 ? 'main' : 'quickcreate';
  const activation = property(form, 'formactivationstate');
  const state = typeof activation === 'number' ? activation : -1;
  const name = property(form, 'name');
  return formFilterMatches(filter, { kind, state, name: typeof name === 'string' ? name : '' });
}

function items(result: unknown): unknown[] {
  const rows = property(result, 'value');
  if (!Array.isArray(rows)) throw new Error('The host returned an invalid Dataverse response.');
  return rows;
}

function nextCookie(annotation: string, nextPage: number): string {
  // The Web API wraps a twice-encoded paging cookie in an XML attribute.
  const pageMatch = /\bpagenumber=["'](\d+)["']/.exec(annotation);
  const cookieMatch = /\bpagingcookie=(["'])(.*?)\1/.exec(annotation);
  if (Number(pageMatch?.[1]) !== nextPage || !cookieMatch) {
    throw new Error('Dataverse returned an invalid continuation for the next form page.');
  }
  const cookie = decodeURIComponent(decodeURIComponent(cookieMatch[2]));
  if (!/^<cookie\b/.test(cookie)) throw new Error('Dataverse returned an invalid form paging cookie.');
  return cookie;
}

function withDeadline<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(signal.reason);
    const timeout = setTimeout(() => fail(new Error('The Power Platform ToolBox host did not respond in time.')), REQUEST_TIMEOUT);
    signal.addEventListener('abort', abort, { once: true });
    void Promise.resolve().then(request).then(value => { cleanup(); resolve(value); }, fail);
  });
}

export type LookupOption = { name: string; label: string };
export type LookupKind = 'solution' | 'entities';

export async function loadLookupOptions(
  kind: LookupKind,
  host: { query(xml: string): Promise<QueryResult>; tables(): Promise<QueryResult> },
  signal: AbortSignal,
): Promise<LookupOption[]> {
  const options = new Map<string, LookupOption>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await withDeadline(() => kind === 'solution' ? host.query(
      `<fetch count="${PAGE_SIZE}" page="${page}"><entity name="solution"><attribute name="uniquename"/><attribute name="friendlyname"/><order attribute="solutionid"/></entity></fetch>`,
    ) : host.tables(), signal);
    const rows = items(result);
    const previousCount = options.size;
    for (const row of rows) {
      const name = property(row, kind === 'solution' ? 'uniquename' : 'LogicalName');
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(name)) continue;
      const displayName = kind === 'solution' ? property(row, 'friendlyname') :
        property(property(property(row, 'DisplayName'), 'UserLocalizedLabel'), 'Label');
      options.set(name, { name, label: typeof displayName === 'string' && displayName.trim() ? displayName : name });
    }
    if (kind === 'entities' || rows.length < PAGE_SIZE) {
      return [...options.values()].sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
    }
    if (options.size === previousCount) throw new Error('Dataverse repeated a solution lookup page.');
  }
  throw new Error('The solution lookup exceeded its page limit.');
}

function retryDelay(error: unknown, attempt: number): number | undefined {
  const response = property(error, 'response');
  const status = property(response, 'status') ?? property(error, 'status') ??
    (error instanceof Error ? Number(/\bstatus(?: code)? (429|502|503|504)\b/i.exec(error.message)?.[1]) : undefined);
  if (status !== 429 && status !== 502 && status !== 503 && status !== 504) return undefined;
  const retryAfter = property(property(response, 'headers'), 'retry-after');
  if (typeof retryAfter === 'string' && /^\d+$/.test(retryAfter)) return Number(retryAfter) * 1_000;
  return 500 * 2 ** attempt;
}

export async function collectMetadata(
  host: Host,
  connection: Connection,
  selection: Selection,
  signal: AbortSignal,
  progress: (message: string) => void,
  webApi = false,
  formFilter?: FormFilter,
) {
  const environment = environmentOrigin(connection.url);
  const filter = formFilter && !isFormFilterEmpty(formFilter) ? normalizeFormFilter(formFilter) : undefined;
  const assertConnection = async () => {
    signal.throwIfAborted();
    const current = await withDeadline(() => host.getConnection(), signal);
    signal.throwIfAborted();
    if (current?.id !== connection.id || environmentOrigin(current.url) !== environment) {
      throw new Error('The assigned Dataverse connection changed during generation. Generate a new preview.');
    }
  };
  async function checked<T>(request: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await assertConnection();
      let response: T;
      try {
        response = await withDeadline(request, signal);
      } catch (error) {
        const delay = retryDelay(error, attempt);
        if (attempt >= 2 || delay === undefined || delay > 10_000) throw error;
        progress('Dataverse is busy. Retrying the metadata request…');
        await withDeadline(() => new Promise<void>(resolve => setTimeout(resolve, delay)), signal);
        continue;
      }
      await assertConnection();
      return response;
    }
  }
  async function objectTypeCode(table: string): Promise<number> {
    const metadata = await checked(() => host.tableMetadata(table));
    const code = property(metadata, 'ObjectTypeCode');
    if (typeof code !== 'number' || !Number.isInteger(code) || code < 1 || code > 2_147_483_647) {
      throw new Error(`Dataverse returned an invalid object type code for ${table}.`);
    }
    return code;
  }

  let scopeFilter = '';
  let solutionJoin = '';
  let solutionId: string | undefined;
  const tablesByCode = new Map<number, string>();
  const allTables = new Set<string>();
  if (selection.kind === 'solution') {
    const result = await checked(() => host.query(
      `<fetch top="2"><entity name="solution"><attribute name="solutionid"/><filter><condition attribute="uniquename" operator="eq" value="${xml(selection.name)}"/></filter></entity></fetch>`,
    ));
    const solutions = items(result);
    const id = property(solutions[0], 'solutionid');
    if (!solutions.length) throw new Error(`Solution ${selection.name} was not found.`);
    if (solutions.length !== 1 || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
      throw new Error('The host returned an invalid solution identity.');
    }
    solutionJoin = `<link-entity name="solutioncomponent" from="objectid" to="formid" link-type="exists"><filter><condition attribute="componenttype" operator="eq" value="60"/><condition attribute="solutionid" operator="eq" value="${xml(id)}"/></filter></link-entity>`;
    solutionId = id;
  } else if (selection.kind === 'entities') {
    for (const table of selection.names) {
      progress(`Resolving table ${table}…`);
      const code = await objectTypeCode(table);
      if (tablesByCode.has(code)) {
        throw new Error(`Dataverse returned a duplicate object type code for ${table}.`);
      }
      tablesByCode.set(code, table);
    }
    // FetchXML filters EntityName fields using the environment's numeric entity codes.
    scopeFilter = `<condition attribute="objecttypecode" operator="in">${[...tablesByCode.keys()].map(code => `<value>${code}</value>`).join('')}</condition>`;
  } else {
    // All scope discovers tables directly from the environment, matching the CLI
    // --all behaviour, and uses their numeric codes to resolve form object types.
    const listTables = host.tables?.bind(host);
    if (!listTables) throw new Error('The host cannot list all tables for the All scope.');
    progress('Discovering all tables…');
    for (const row of items(await checked(() => listTables()))) {
      const name = property(row, 'LogicalName');
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(name)) continue;
      allTables.add(name);
      const code = property(row, 'ObjectTypeCode');
      if (typeof code === 'number' && Number.isInteger(code)) tablesByCode.set(code, name);
    }
  }

  // Type and activation state narrow the query server-side; name globs cannot be
  // expressed in FetchXML and are applied client-side after paging.
  const typeValues = filter?.types?.length ? filter.types.map(kind => formKindValues[kind]) : SUPPORTED_FORM_TYPES;
  const typeFilter = `<condition attribute="type" operator="in">${typeValues.map(value => `<value>${value}</value>`).join('')}</condition>`;
  const stateFilter = filter?.states?.length
    ? `<condition attribute="formactivationstate" operator="in">${filter.states.map(state => `<value>${formStateValues[state]}</value>`).join('')}</condition>`
    : '';
  const rawForms: unknown[] = [];
  const seen = new Set<string>();
  let cookie = '';
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`The selection exceeded ${MAX_PAGES} form pages. Choose a smaller scope.`);
    progress(`Reading forms, page ${page}…`);
    const result = await checked(() => host.query(
      `<fetch count="${PAGE_SIZE}" page="${page}"${cookie ? ` paging-cookie="${xml(cookie)}"` : ''}><entity name="systemform"><attribute name="formid"/><attribute name="formjson"/><attribute name="name"/><attribute name="objecttypecode"/><attribute name="type"/><attribute name="formactivationstate"/><order attribute="formid"/><filter>${typeFilter}${stateFilter}${scopeFilter}</filter>${solutionJoin}</entity></fetch>`,
    ));
    const pageItems = items(result);
    if (pageItems.length > PAGE_SIZE) throw new Error('PPTB did not respect the requested Dataverse page size.');
    for (const form of pageItems) {
      const id = property(form, 'formid');
      if (typeof id !== 'string' || seen.has(id.toLowerCase())) throw new Error('Dataverse returned a missing or repeated form ID while paging.');
      seen.add(id.toLowerCase());
      const code = property(form, 'objecttypecode');
      const table = typeof code === 'number' ? tablesByCode.get(code) : undefined;
      rawForms.push(table ? { ...(form as Record<string, unknown>), objecttypecode: table } : form);
    }
    const more = property(result, '@Microsoft.Dynamics.CRM.morerecords');
    const continuation = property(result, '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie');
    if (more === false) break;
    if (typeof continuation === 'string' && continuation) {
      cookie = nextCookie(continuation, page + 1);
      continue;
    }
    if (more === true && pageItems.length === 0) {
      throw new Error('PPTB did not return the continuation needed to finish reading forms. Choose a smaller scope.');
    }
    // Some PPTB host versions omit the FetchXML annotations. Simple paging remains
    // valid within this tool's page limit, which is below Dataverse's 50,000-row limit.
    if (more === true || pageItems.length === PAGE_SIZE) {
      cookie = '';
      continue;
    }
    break;
  }
  // Name globs cannot be expressed in FetchXML, so the filter is applied before
  // reading columns, referenced Quick Views, or process stages.
  const forms = filter ? rawForms.filter(form => formMatchesFilter(form, filter)) : rawForms;
  const diagnostics: string[] = [];
  if (!forms.length) {
    const guidance = filter
      ? 'The form filter matched no Main or Quick Create forms. Widen the form type, state, or name filter or choose a different scope.'
      : 'No Main or Quick Create forms were found for this selection.';
    if (!webApi) throw new Error(`${guidance} Enable Web API generation to emit table schemas without forms.`);
    diagnostics.push(`${guidance} Continuing with Web API table metadata only.`);
  }

  const tables = new Set<string>();
  for (const form of forms) {
    const table = property(form, 'objecttypecode');
    if (typeof table !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(table)) {
      throw new Error('A form has a missing or invalid table logical name.');
    }
    tables.add(table);
  }
  const formTables = new Set(tables);
  if (webApi && selection.kind === 'entities') {
    for (const name of selection.names) tables.add(name);
  }
  if (webApi && selection.kind === 'all') {
    for (const name of allTables) tables.add(name);
  }
  if (webApi && solutionId) {
    const tableById = host.tableMetadataById?.bind(host);
    if (!tableById) throw new Error('The host cannot resolve table components by metadata ID.');
    const ids = new Set<string>();
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new Error('The solution exceeded the table component page limit.');
      const result = await checked(() => host.query(
        `<fetch count="${PAGE_SIZE}" page="${page}"><entity name="solutioncomponent"><attribute name="objectid"/><order attribute="solutioncomponentid"/><filter><condition attribute="componenttype" operator="eq" value="1"/><condition attribute="solutionid" operator="eq" value="${xml(solutionId)}"/></filter></entity></fetch>`,
      ));
      const components = items(result);
      const count = ids.size;
      for (const component of components) {
        const id = property(component, 'objectid');
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid table component ID.');
        ids.add(id.toLowerCase());
      }
      if (property(result, '@Microsoft.Dynamics.CRM.morerecords') === false || components.length < PAGE_SIZE) break;
      if (ids.size === count) throw new Error('Dataverse repeated a table component page.');
    }
    for (const id of ids) {
      const name = property(await checked(() => tableById(id)), 'LogicalName');
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Invalid solution table logical name.');
      tables.add(name);
    }
  }
  const attributes: Record<string, unknown[]> = Object.create(null);
  for (const table of [...tables].sort()) {
    progress(`Reading columns for ${table}…`);
    const result = await checked(() => host.attributes(table));
    if (property(result, '@odata.nextLink')) throw new Error(`PPTB returned incomplete column metadata for ${table}.`);
    const columns = items(result);
    const choiceOptions = host.choiceOptions?.bind(host);
    const lookupMetadata = host.lookupMetadata?.bind(host);
    if (!choiceOptions && !lookupMetadata) {
      attributes[table] = columns;
      continue;
    }
    const enriched: unknown[] = [];
    for (const column of columns) {
      if (column === null || typeof column !== 'object' || !('LogicalName' in column)) {
        enriched.push(column);
        continue;
      }
      const name = column.LogicalName;
      const kind = attributeKind(column);
      const metadataType = typeof kind === 'string' ? choiceMetadataTypes.get(kind) : undefined;
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) {
        enriched.push(column);
      } else if (metadataType && choiceOptions) {
        const optionSet = await checked(() => choiceOptions(table, name, metadataType));
        enriched.push({ ...column, OptionSet: optionSet });
      } else if (lookupMetadata && lookupKinds.has(kind)) {
        const { Targets } = await checked(() => lookupMetadata(table, name));
        enriched.push({ ...column, Targets });
      } else {
        enriched.push(column);
      }
    }
    attributes[table] = enriched;
  }
  const source: Source = { environment, selection, ...(filter ? { formFilter: filter } : {}) };
  const ids = referencedQuickViewIds(forms);
  const quickViews: unknown[] = [];
  for (let offset = 0; offset < ids.length; offset += 25) {
    const values = ids.slice(offset, offset + 25).map(id => `<value>${id}</value>`).join('');
    const result = await checked(() => host.query(
      `<fetch><entity name="systemform"><attribute name="formid"/><attribute name="formjson"/><filter><condition attribute="type" operator="eq" value="6"/><condition attribute="formid" operator="in">${values}</condition></filter></entity></fetch>`,
    ));
    quickViews.push(...items(result));
  }
  if (selection.kind === 'entities') {
    for (const table of selection.names) {
      if (!formTables.has(table)) diagnostics.push(`No Main or Quick Create forms were found for ${table}.`);
    }
  }
  const stages: unknown[] = [];
  const processStages = host.processStages?.bind(host);
  if (processStages) {
    const codesByTable = new Map([...tablesByCode].map(([code, table]) => [table, code]));
    for (const table of [...tables].sort()) {
      if (!forms.some(form => property(form, 'objecttypecode') === table && property(form, 'type') === 2)) continue;
      const code = codesByTable.get(table) ?? await objectTypeCode(table);
      for (const stage of items(await checked(() => processStages(code)))) {
        stages.push({ primaryentitytypecode: table, clientdata: property(stage, 'clientdata') });
      }
    }
  }
  return { source, forms, attributes, quickViews, stages, diagnostics };
}
