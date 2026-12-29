import { setTimeout as delay } from 'node:timers/promises';
import type { FormFilter, Source } from '../core';
import {
  attributeKind, choiceMetadataTypes, describeFormFilter, formKindValues, formNameMatcher,
  formStateValues, isFormFilterEmpty, lookupKinds, referencedQuickViewIds,
} from '../core';

const apiPath = '/api/data/v9.2/';
const formFields = 'formid,name,type,objecttypecode,formactivationstate,formjson';
const guidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu;

type RecordData = Record<string, unknown>;
type Report = (message: string) => void;
type Credentials = { mode: 'azure-cli'; tenant?: string } |
  ({ tenant: string; clientId: string } & ({ mode: 'device-code' } | { mode: 'client-secret'; secret: string }));

type AccessToken = { accessToken: string; expires: number };

function cachedTokenProvider(acquire: () => Promise<AccessToken>): () => Promise<string> {
  let cached: AccessToken | undefined;
  let pending: Promise<string> | undefined;
  return () => {
    if (cached && cached.expires - Date.now() > 30_000) return Promise.resolve(cached.accessToken);
    pending ??= acquire().then(result => {
      cached = result;
      return result.accessToken;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

function record(data: unknown): RecordData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Dataverse returned an invalid record.');
  }
  return data as RecordData;
}

function field(data: RecordData, name: string): string {
  const value = data[name];
  if (typeof value !== 'string' || !value) throw new Error(`Dataverse response is missing ${name}.`);
  return value;
}

function guid(data: RecordData, name: string): string {
  const value = field(data, name);
  if (!guidPattern.test(value)) throw new Error(`Dataverse returned an invalid ${name}.`);
  return value.toLowerCase();
}

export function environmentOrigin(input: string): string {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash || url.port) {
    throw new Error('Provide an HTTPS Dataverse environment URL without credentials, port, path, query or fragment.');
  }
  return url.origin;
}

function odataString(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

function resource(path: string, options: Record<string, string>): string {
  return `${path}?${new URLSearchParams(options)}`;
}

async function deviceSignIn(
  client: import('@azure/msal-node').PublicClientApplication,
  scopes: string[],
  signal: AbortSignal,
  report: Report,
) {
  const request: import('@azure/msal-node').DeviceCodeRequest = {
    scopes,
    cancel: signal.aborted,
    deviceCodeCallback: response => {
      request.cancel = signal.aborted;
      if (!signal.aborted) report(response.message);
    },
  };
  const abort = () => { request.cancel = true; };
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await client.acquireTokenByDeviceCode(request);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function retryAfter(response: Response, fallback: number): number {
  const value = response.headers.get('retry-after');
  if (!value) return fallback;
  if (/^\d+$/u.test(value)) return Number(value) * 1000;
  const when = Date.parse(value);
  return Number.isNaN(when) ? fallback : Math.max(0, when - Date.now());
}

export class Dataverse {
  constructor(
    private readonly environment: string,
    private readonly token: () => Promise<string>,
    private readonly signal: AbortSignal,
    private readonly report: Report,
    private readonly request = fetch,
  ) {}

  private url(path: string): URL {
    const url = new URL(path, `${this.environment}${apiPath}`);
    if (url.origin !== this.environment || !url.pathname.startsWith(apiPath) ||
        url.username || url.password || url.hash) {
      throw new Error('Dataverse returned a continuation outside the configured Web API.');
    }
    return url;
  }

  private async get(path: string): Promise<unknown> {
    const url = this.url(path);
    const token = await this.token();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      this.signal.throwIfAborted();
      const fallback = 500 * 2 ** attempt;
      let response: Response;
      try {
        response = await this.request(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'OData-MaxVersion': '4.0',
            'OData-Version': '4.0',
            Prefer: 'odata.maxpagesize=500',
          },
          redirect: 'error',
          signal: AbortSignal.any([this.signal, AbortSignal.timeout(30_000)]),
        });
      } catch {
        this.signal.throwIfAborted();
        if (attempt === 3) throw new Error('Unable to reach Dataverse. Check connectivity and the environment URL.');
        await delay(fallback, undefined, { signal: this.signal });
        continue;
      }
      if (response.ok) {
        try {
          return await response.json();
        } catch {
          this.signal.throwIfAborted();
          throw new Error('Dataverse returned an unreadable JSON response.');
        }
      }
      await response.body?.cancel();
      const requestId = ['x-ms-service-request-id', 'req_id'].map(key => response.headers.get(key))
        .find(value => value && guidPattern.test(value));
      const wait = retryAfter(response, fallback);
      if ([429, 502, 503, 504].includes(response.status) && attempt < 3 && wait <= 60_000) {
        this.report(`Dataverse returned HTTP ${response.status}. Retrying after ${Math.ceil(wait / 1000)} seconds.`);
        await delay(wait, undefined, { signal: this.signal });
        continue;
      }
      const hint = response.status === 401 || response.status === 403 ? ' Check the connection and metadata permissions.' : '';
      throw new Error(`Dataverse request failed with HTTP ${response.status}${requestId ? ` (request ${requestId})` : ''}.${hint}`);
    }
    throw new Error('Dataverse retries were exhausted.');
  }

  async list(path: string): Promise<RecordData[]> {
    const records: RecordData[] = [];
    const visited = new Set<string>();
    let link: string | undefined = path;
    for (let page = 0; link && page < 10_000; page += 1) {
      const url = this.url(link).href;
      if (visited.has(url)) throw new Error('Dataverse repeated a paging continuation.');
      visited.add(url);
      const result = record(await this.get(url));
      if (!Array.isArray(result.value)) throw new Error('Dataverse collection is missing its value array.');
      records.push(...result.value.map(record));
      const next = result['@odata.nextLink'];
      if (next !== undefined && (typeof next !== 'string' || !next)) {
        throw new Error('Dataverse returned an invalid paging continuation.');
      }
      link = next;
    }
    if (link) throw new Error('Dataverse paging exceeded the maximum page count.');
    return records;
  }
}

async function createTokenProvider(
  environment: string,
  credentials: Credentials,
  signal: AbortSignal,
  report: Report,
): Promise<() => Promise<string>> {
  if (credentials.mode === 'azure-cli') {
    const { AzureCliCredential } = await import('@azure/identity');
    const credential = new AzureCliCredential({ tenantId: credentials.tenant, processTimeoutInMs: 30_000 });
    return cachedTokenProvider(async () => {
      try {
        const result = await credential.getToken(`${environment}/.default`, { abortSignal: signal });
        if (!result?.token) throw new Error('Token was not returned.');
        return { accessToken: result.token, expires: result.expiresOnTimestamp };
      } catch {
        signal.throwIfAborted();
        throw new Error('Azure CLI authentication failed. Install Azure CLI and run az login for the Dataverse tenant, then retry.');
      }
    });
  }
  const { ConfidentialClientApplication, PublicClientApplication } = await import('@azure/msal-node');
  const auth = {
    authority: `https://login.microsoftonline.com/${credentials.tenant}`,
    clientId: credentials.clientId,
  };
  const confidential = credentials.mode === 'client-secret'
    ? new ConfidentialClientApplication({ auth: { ...auth, clientSecret: credentials.secret } })
    : null;
  const interactive = confidential ? null : new PublicClientApplication({ auth });
  const deviceScopes = [`${environment}/user_impersonation`];
  return cachedTokenProvider(async () => {
    try {
      signal.throwIfAborted();
      const accounts = await interactive?.getTokenCache().getAllAccounts();
      const result = confidential
        ? await confidential.acquireTokenByClientCredential({ scopes: [`${environment}/.default`] })
        : accounts?.[0]
          ? await interactive?.acquireTokenSilent({ scopes: deviceScopes, account: accounts[0] })
          : interactive && await deviceSignIn(interactive, deviceScopes, signal, report);
      if (!result?.accessToken) throw new Error('Token was not returned.');
      return { accessToken: result.accessToken, expires: result.expiresOn?.getTime() ?? Date.now() + 60_000 };
    } catch (error) {
      signal.throwIfAborted();
      const code = error instanceof Error && 'errorCode' in error && typeof error.errorCode === 'string' &&
        /^[a-z0-9_]+$/iu.test(error.errorCode) ? ` (${error.errorCode})` : '';
      throw new Error(`Microsoft Entra authentication failed${code}. Check the tenant, app registration and configured authentication mode.`);
    }
  });
}

function formQuery(formFilter: FormFilter | undefined, additional?: string): string {
  const conditions: string[] = [];
  const types = formFilter?.types?.length ? formFilter.types : undefined;
  conditions.push(types
    ? `(${types.map(kind => `type eq ${formKindValues[kind]}`).join(' or ')})`
    : '(type eq 2 or type eq 7)');
  const states = formFilter?.states;
  if (states?.length) {
    conditions.push(`(${states.map(state => `formactivationstate eq ${formStateValues[state]}`).join(' or ')})`);
  }
  if (additional) conditions.push(`(${additional})`);
  return resource('systemforms', {
    $select: formFields,
    $orderby: 'formid asc',
    $filter: conditions.join(' and '),
  });
}

/**
 * Apply the name part of a form filter to fetched forms. Type and activation
 * state are pushed into the OData query, so this only narrows by name. It is
 * used before reading attribute metadata, referenced Quick Views, and process
 * stages; the Quick Views themselves are never filtered by name.
 */
export function applyFormNameFilter(
  forms: readonly RecordData[],
  formFilter: FormFilter | undefined,
): RecordData[] {
  const matches = formNameMatcher(formFilter?.names);
  return forms.filter(form => matches(field(form, 'name')));
}

async function resolveSolution(client: Dataverse, name: string): Promise<string> {
  const solutions = await client.list(resource('solutions', {
    $select: 'solutionid',
    $filter: `uniquename eq ${odataString(name)}`,
  }));
  if (solutions.length !== 1) throw new Error(`Could not uniquely resolve solution ${name}.`);
  return guid(solutions[0], 'solutionid');
}

export async function scopedForms(source: Source, client: Dataverse, solutionId?: string): Promise<RecordData[]> {
  const selection = source.selection;
  const formFilter = source.formFilter;
  if (selection.kind === 'all') return client.list(formQuery(formFilter));
  if (selection.kind === 'entities') {
    const forms: RecordData[] = [];
    for (let offset = 0; offset < selection.names.length; offset += 25) {
      const conditions = selection.names.slice(offset, offset + 25)
        .map(name => `objecttypecode eq ${odataString(name)}`);
      forms.push(...await client.list(formQuery(formFilter, conditions.join(' or '))));
    }
    return forms;
  }
  solutionId ??= await resolveSolution(client, selection.name);
  const components = await client.list(resource('solutioncomponents', {
    $select: 'objectid',
    $filter: `componenttype eq 60 and _solutionid_value eq ${solutionId}`,
    $orderby: 'solutioncomponentid asc',
  }));
  const ids = [...new Set(components.map(component => guid(component, 'objectid')))].sort();
  const forms: RecordData[] = [];
  for (let offset = 0; offset < ids.length; offset += 25) {
    const conditions = ids.slice(offset, offset + 25).map(id => `formid eq ${id}`);
    forms.push(...await client.list(formQuery(formFilter, conditions.join(' or '))));
  }
  return forms;
}

export async function scopedWebApiTables(source: Source, client: Dataverse, solutionId?: string): Promise<string[]> {
  const selection = source.selection;
  if (selection.kind === 'entities') return selection.names;
  const metadataOptions = { $select: 'LogicalName' };
  if (selection.kind === 'all') {
    return (await client.list(resource('EntityDefinitions', metadataOptions))).map(row => field(row, 'LogicalName'));
  }
  solutionId ??= await resolveSolution(client, selection.name);
  const components = await client.list(resource('solutioncomponents', {
    $select: 'objectid',
    $filter: `componenttype eq 1 and _solutionid_value eq ${solutionId}`,
  }));
  const ids = [...new Set(components.map(component => guid(component, 'objectid')))].sort();
  const names: string[] = [];
  for (let offset = 0; offset < ids.length; offset += 25) {
    const filter = ids.slice(offset, offset + 25).map(id => `MetadataId eq ${id}`).join(' or ');
    names.push(...(await client.list(resource('EntityDefinitions', { ...metadataOptions, $filter: filter })))
      .map(row => field(row, 'LogicalName')));
  }
  return names;
}

export async function loadDataverse(source: Source, credentials: Credentials, signal: AbortSignal, report: Report, webApi = false) {
  const token = await createTokenProvider(source.environment, credentials, signal, report);
  const client = new Dataverse(source.environment, token, signal, report);
  report('Reading forms from Dataverse.');
  const solutionId = source.selection.kind === 'solution' ? await resolveSolution(client, source.selection.name) : undefined;
  const candidates = await scopedForms(source, client, solutionId);
  const formById = new Map<string, RecordData>();
  for (const form of candidates) {
    const id = guid(form, 'formid');
    if (form.type !== 2 && form.type !== 7) throw new Error(`Dataverse returned an unexpected form kind for ${id}.`);
    formById.set(id, form);
  }
  const filterApplied = !isFormFilterEmpty(source.formFilter);
  const forms = applyFormNameFilter([...formById.values()], source.formFilter);
  const formTables = new Set(forms.map(form => field(form, 'objecttypecode')));
  if (source.selection.kind === 'entities') {
    for (const name of source.selection.names) {
      if (!formTables.has(name)) report(`No supported forms were returned for table ${name}.`);
    }
  }
  if (!forms.length) {
    if (!webApi) {
      throw new Error(filterApplied
        ? `No forms matched the form filter (${describeFormFilter(source.formFilter)}). Adjust or remove the form filters.`
        : 'No supported forms were selected.');
    }
    if (filterApplied) report('No forms matched the form filter; continuing with Web API table metadata.');
  }
  const schemaTables = webApi ? await scopedWebApiTables(source, client, solutionId) : [];
  const names = [...new Set([...formTables, ...schemaTables])].sort();

  report(`Reading attribute metadata for ${names.length} tables.`);
  const attributes: Record<string, RecordData[]> = Object.create(null);
  const stages: RecordData[] = [];
  for (let offset = 0; offset < names.length; offset += 4) {
    await Promise.all(names.slice(offset, offset + 4).map(async name => {
      const path = `EntityDefinitions(LogicalName=${odataString(name)})/Attributes`;
      const rows = await client.list(resource(
        path,
        { $select: 'LogicalName,AttributeType,AttributeTypeName,IsValidForRead,IsValidForCreate,IsValidForUpdate' },
      ));
      const kinds = new Set(rows.map(attributeKind));
      const optionSets = new Map<unknown, unknown>();
      for (const [kind, metadataType] of choiceMetadataTypes) {
        if (!kinds.has(kind)) continue;
        const choices = await client.list(resource(`${path}/Microsoft.Dynamics.CRM.${metadataType}`, {
          $select: 'LogicalName',
          $expand: 'OptionSet($select=Options)',
        }));
        for (const choice of choices) optionSets.set(choice.LogicalName, choice.OptionSet);
      }
      const lookupTargets = new Map<unknown, unknown>();
      if ([...kinds].some(kind => lookupKinds.has(kind))) {
        const lookups = await client.list(resource(`${path}/Microsoft.Dynamics.CRM.LookupAttributeMetadata`, {
          $select: 'LogicalName,Targets',
        }));
        for (const lookup of lookups) lookupTargets.set(lookup.LogicalName, lookup.Targets);
      }
      attributes[name] = rows.map(row => ({
        ...row, OptionSet: optionSets.get(row.LogicalName), Targets: lookupTargets.get(row.LogicalName),
      }));
      if (forms.some(form => form.type === 2 && form.objecttypecode === name)) {
        stages.push(...await client.list(resource('processstages', {
          $select: 'primaryentitytypecode,clientdata',
          $filter: `primaryentitytypecode eq ${odataString(name)} and processid/category eq 4 and processid/statecode eq 1`,
        })));
      }
    }));
  }
  const ids = referencedQuickViewIds(forms);
  const quickViews: RecordData[] = [];
  for (let offset = 0; offset < ids.length; offset += 25) {
    const filter = ids.slice(offset, offset + 25).map(id => `formid eq ${id}`).join(' or ');
    quickViews.push(...await client.list(resource('systemforms', {
      $select: 'formid,formjson',
      $filter: `type eq 6 and (${filter})`,
    })));
  }
  return { forms, attributes, quickViews, stages };
}
