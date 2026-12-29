import { formKinds, formStates, normalizeFormFilter } from './form-filter';
import type { FormKind, FormState } from './form-filter';

export const configFileName = 'xrmtypesgen.config.json';

export class ConfigError extends Error {}

export type GenerationConfig = {
  // A JSON Schema reference kept only so editors validate the file and so it
  // round-trips through a load/save; it is not a generation setting.
  $schema?: string;
  url?: string;
  tenant?: string;
  clientId?: string;
  auth?: 'azure-cli' | 'device-code' | 'client-secret';
  solution?: string;
  entities?: string[];
  all?: boolean;
  out?: string;
  snapshotIn?: string;
  snapshotOut?: string;
  check?: boolean;
  webApi?: boolean;
  formTypes?: FormKind[];
  formStates?: FormState[];
  formNames?: string[];
};

const allowedProperties = [
  'url',
  'tenant',
  'clientId',
  'auth',
  'solution',
  'entities',
  'all',
  'out',
  'snapshotIn',
  'snapshotOut',
  'check',
  'webApi',
  'formTypes',
  'formStates',
  'formNames',
] as const;

const allowedPropertySet = new Set<string>(allowedProperties);

// Annotation keywords that may appear in the file but are not generation
// settings. They are validated for type, carried through, and otherwise ignored.
const metadataProperties = new Set<string>(['$schema']);

const authModes = ['azure-cli', 'device-code', 'client-secret'] as const;

const booleanProperties = ['all', 'check', 'webApi'] as const;

// Keys that are never allowed in a config file. Credential-ish keys are matched
// case-insensitively so common spellings cannot slip through.
const disallowedProperties = new Map<string, string>([
  ['prune', 'prune is a destructive operation that must be requested explicitly on the command line with --prune.'],
  ['config', 'config files cannot reference another config file.'],
]);

const credentialProperties = new Set([
  'secret',
  'clientsecret',
  'client_secret',
  'password',
  'token',
  'apikey',
  'credentials',
  'clientsecretvalue',
]);

function disallowedMessage(key: string, source: string): string {
  const lower = key.toLowerCase();
  if (disallowedProperties.has(lower)) {
    return `Property "${key}" is not allowed in ${source}: ${disallowedProperties.get(lower)} Remove it from the file.`;
  }
  if (credentialProperties.has(lower)) {
    return `Property "${key}" is not allowed in ${source}. Credentials and client secrets must be supplied through environment variables (for example XRM_CLIENT_SECRET) or CLI arguments, never a config file.`;
  }
  return `Property "${key}" is not allowed in ${source}.`;
}

function isDisallowed(key: string): boolean {
  const lower = key.toLowerCase();
  return disallowedProperties.has(lower) || credentialProperties.has(lower);
}

function readString(record: Record<string, unknown>, key: string, source: string): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ConfigError(`Property "${key}" in ${source} must be a nonempty string.`);
  }
  return value.trim();
}

function readBoolean(record: Record<string, unknown>, key: string, source: string): boolean | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new ConfigError(`Property "${key}" in ${source} must be a boolean.`);
  }
  return value;
}

function readEnumArray<T extends string>(
  record: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  source: string,
): T[] | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) ||
      value.some(entry => typeof entry !== 'string' || !allowed.includes(entry.trim().toLowerCase() as T))) {
    throw new ConfigError(`Property "${key}" in ${source} must be an array containing only: ${allowed.join(', ')}.`);
  }
  return value as T[];
}

function readStringArray(record: Record<string, unknown>, key: string, source: string): string[] | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string' || entry.trim() === '')) {
    throw new ConfigError(`Property "${key}" in ${source} must be an array of nonempty strings.`);
  }
  return value as string[];
}

export function validateGenerationConfig(value: unknown, source: string): GenerationConfig {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConfigError(`${source} must contain a JSON object at the top level.`);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (isDisallowed(key)) throw new ConfigError(disallowedMessage(key, source));
  }
  for (const key of Object.keys(record)) {
    if (metadataProperties.has(key)) continue;
    if (!allowedPropertySet.has(key)) {
      throw new ConfigError(`Unknown property "${key}" in ${source}. Allowed properties: ${allowedProperties.join(', ')}.`);
    }
  }

  const config: GenerationConfig = {};
  const schemaReference = readString(record, '$schema', source);
  if (schemaReference !== undefined) config.$schema = schemaReference;
  const url = readString(record, 'url', source);
  if (url !== undefined) config.url = url;
  const tenant = readString(record, 'tenant', source);
  if (tenant !== undefined) config.tenant = tenant;
  const clientId = readString(record, 'clientId', source);
  if (clientId !== undefined) config.clientId = clientId;

  const auth = record['auth'];
  if (auth !== undefined) {
    if (typeof auth !== 'string' || !(authModes as readonly string[]).includes(auth)) {
      throw new ConfigError(`Property "auth" in ${source} must be one of: ${authModes.join(', ')}.`);
    }
    config.auth = auth as GenerationConfig['auth'];
  }

  const solution = readString(record, 'solution', source);
  if (solution !== undefined) config.solution = solution;

  const entities = record['entities'];
  if (entities !== undefined) {
    if (!Array.isArray(entities) || entities.length === 0 ||
        entities.some(entity => typeof entity !== 'string' || entity.trim() === '')) {
      throw new ConfigError(`Property "entities" in ${source} must be a nonempty array of nonempty strings.`);
    }
    config.entities = (entities as string[]).map(entity => entity.trim());
  }

  const formFilter = normalizeFormFilter({
    types: readEnumArray(record, 'formTypes', formKinds, source),
    states: readEnumArray(record, 'formStates', formStates, source),
    names: readStringArray(record, 'formNames', source),
  });
  if (formFilter?.types) config.formTypes = [...formFilter.types];
  if (formFilter?.states) config.formStates = [...formFilter.states];
  if (formFilter?.names) config.formNames = [...formFilter.names];

  for (const key of booleanProperties) {
    const value = readBoolean(record, key, source);
    if (value !== undefined) {
      if (key === 'all') config.all = value;
      else if (key === 'check') config.check = value;
      else config.webApi = value;
    }
  }

  const out = readString(record, 'out', source);
  if (out !== undefined) config.out = out;
  const snapshotIn = readString(record, 'snapshotIn', source);
  if (snapshotIn !== undefined) config.snapshotIn = snapshotIn;
  const snapshotOut = readString(record, 'snapshotOut', source);
  if (snapshotOut !== undefined) config.snapshotOut = snapshotOut;

  return config;
}

export function parseGenerationConfig(text: string, source: string): GenerationConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown parse error';
    throw new ConfigError(`Invalid JSON in ${source}: ${detail}. Fix the JSON syntax or remove the file.`);
  }
  return validateGenerationConfig(parsed, source);
}

export function serializeGenerationConfig(config: GenerationConfig): string {
  return JSON.stringify(config, null, 2) + '\n';
}
