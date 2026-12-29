import { ConfigError, normalizeFormFilter, parseGenerationConfig, serializeGenerationConfig } from '../../../src/core';
import type { FormFilter, GenerationConfig } from '../../../src/core';

export type ToolScope = {
  kind: 'solution' | 'entities' | 'all';
  names: string[];
  webApi: boolean;
  formFilter: FormFilter;
};

function scopeFilter(config: GenerationConfig): FormFilter {
  return normalizeFormFilter({
    types: config.formTypes,
    states: config.formStates,
    names: config.formNames,
  }) ?? {};
}

export function readScope(config: GenerationConfig): ToolScope {
  const webApi = config.webApi ?? false;
  const formFilter = scopeFilter(config);
  if (config.solution !== undefined) {
    return { kind: 'solution', names: [config.solution], webApi, formFilter };
  }
  if (config.entities !== undefined) {
    return { kind: 'entities', names: [...config.entities], webApi, formFilter };
  }
  if (config.all === true) {
    return { kind: 'all', names: [], webApi, formFilter };
  }
  throw new ConfigError('The configuration must select a solution ("solution"), tables ("entities") or all tables ("all").');
}

export function withScope(base: GenerationConfig | undefined, scope: ToolScope): GenerationConfig {
  const config: GenerationConfig = { ...base };
  delete config.solution;
  delete config.entities;
  delete config.all;
  if (scope.kind === 'solution') config.solution = scope.names[0];
  else if (scope.kind === 'entities') config.entities = [...scope.names];
  else config.all = true;
  config.webApi = scope.webApi;
  const formFilter = normalizeFormFilter(scope.formFilter);
  delete config.formTypes;
  delete config.formStates;
  delete config.formNames;
  if (formFilter?.types?.length) config.formTypes = [...formFilter.types];
  if (formFilter?.states?.length) config.formStates = [...formFilter.states];
  if (formFilter?.names?.length) config.formNames = [...formFilter.names];
  return config;
}

export function loadConfigText(text: string, source: string): GenerationConfig {
  return parseGenerationConfig(text, source);
}

export function saveConfigText(config: GenerationConfig): string {
  return serializeGenerationConfig(config);
}
