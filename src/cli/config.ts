import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const configFileName = 'xrmtypesgen.config.json';

export class ConfigError extends Error {}

export type GenerationConfig = {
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
};

export type CliValues = Record<string, string | boolean | undefined>;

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
] as const;

const allowedPropertySet = new Set<string>(allowedProperties);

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

function parseConfig(text: string, source: string): GenerationConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown parse error';
    throw new ConfigError(`Invalid JSON in ${source}: ${detail}. Fix the JSON syntax or remove the file.`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError(`${source} must contain a JSON object at the top level.`);
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (isDisallowed(key)) throw new ConfigError(disallowedMessage(key, source));
  }
  for (const key of Object.keys(record)) {
    if (!allowedPropertySet.has(key)) {
      throw new ConfigError(`Unknown property "${key}" in ${source}. Allowed properties: ${allowedProperties.join(', ')}.`);
    }
  }

  const config: GenerationConfig = {};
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

export function discoverConfig(cwd: string): string | undefined {
  const candidate = resolve(cwd, configFileName);
  try {
    return statSync(candidate).isFile() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveConfig(
  configPath: string | undefined,
  cwd: string,
): Promise<{ config: GenerationConfig; baseDir: string; source: string } | undefined> {
  const discovered = configPath !== undefined ? resolve(cwd, configPath) : discoverConfig(cwd);
  if (discovered === undefined) return undefined;
  const source = discovered;
  let text: string;
  try {
    text = await readFile(discovered, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown read error';
    throw new ConfigError(`Cannot read config file ${source}: ${detail}`);
  }
  return { config: parseConfig(text, source), baseDir: dirname(discovered), source };
}

export function mergeOptions(cli: CliValues, config: GenerationConfig, baseDir: string): CliValues {
  const merged: CliValues = { ...cli };

  // A CLI selector replaces every selector in the config; mixing them would be ambiguous.
  const cliSelector = cli.solution !== undefined || cli.entities !== undefined || cli.all !== undefined;
  if (!cliSelector) {
    if (config.solution !== undefined) merged.solution = config.solution;
    if (config.entities !== undefined) merged.entities = config.entities.join(',');
    if (config.all !== undefined) merged.all = config.all;
  }

  if (merged.url === undefined && config.url !== undefined) merged.url = config.url;
  if (merged.tenant === undefined && config.tenant !== undefined) merged.tenant = config.tenant;
  if (merged['client-id'] === undefined && config.clientId !== undefined) merged['client-id'] = config.clientId;
  if (merged.auth === undefined && config.auth !== undefined) merged.auth = config.auth;

  if (merged.out === undefined && config.out !== undefined) merged.out = resolve(baseDir, config.out);
  if (merged['snapshot-in'] === undefined && config.snapshotIn !== undefined) merged['snapshot-in'] = resolve(baseDir, config.snapshotIn);
  if (merged['snapshot-out'] === undefined && config.snapshotOut !== undefined) merged['snapshot-out'] = resolve(baseDir, config.snapshotOut);

  if (merged.check === undefined && config.check !== undefined) merged.check = config.check;
  if (merged['web-api'] === undefined && config.webApi !== undefined) merged['web-api'] = config.webApi;

  return merged;
}
