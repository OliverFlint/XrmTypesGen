import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { configFileName, ConfigError, parseGenerationConfig } from '../core/config';
import type { GenerationConfig } from '../core/config';

export { configFileName, ConfigError };
export type { GenerationConfig };

export type CliValues = Record<string, string | boolean | string[] | undefined>;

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
  return { config: parseGenerationConfig(text, source), baseDir: dirname(discovered), source };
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

  // An explicit CLI filter array replaces the corresponding config array; the
  // other filter kinds still fall back to the config.
  for (const [key, values] of [
    ['form-type', config.formTypes],
    ['form-state', config.formStates],
    ['form-name', config.formNames],
  ] as const) {
    if (merged[key] === undefined && values !== undefined) merged[key] = [...values];
  }

  return merged;
}
