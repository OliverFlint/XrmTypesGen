import { ConfigError, parseGenerationConfig, serializeGenerationConfig } from '../../../src/core';
import type { GenerationConfig } from '../../../src/core';

export type ToolScope = { kind: 'solution' | 'entities'; names: string[]; webApi: boolean };

export function readScope(config: GenerationConfig): ToolScope {
  if (config.all === true) {
    throw new ConfigError(
      'The configuration selects all tables ("all": true), which the Power Platform ToolBox tool cannot apply. '
      + 'Choose a solution or a list of tables instead.',
    );
  }
  if (config.solution !== undefined) {
    return { kind: 'solution', names: [config.solution], webApi: config.webApi ?? false };
  }
  if (config.entities !== undefined) {
    return { kind: 'entities', names: [...config.entities], webApi: config.webApi ?? false };
  }
  throw new ConfigError('The configuration must select a solution ("solution"), tables ("entities") or all tables ("all").');
}

export function withScope(base: GenerationConfig | undefined, scope: ToolScope): GenerationConfig {
  const config: GenerationConfig = { ...base };
  delete config.solution;
  delete config.entities;
  delete config.all;
  if (scope.kind === 'solution') config.solution = scope.names[0];
  else config.entities = [...scope.names];
  config.webApi = scope.webApi;
  return config;
}

export function loadConfigText(text: string, source: string): GenerationConfig {
  return parseGenerationConfig(text, source);
}

export function saveConfigText(config: GenerationConfig): string {
  return serializeGenerationConfig(config);
}
