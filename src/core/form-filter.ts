// Shared form filter contract. The same value shape flows through the CLI, the
// configuration file, the snapshot source, and the PPTB tool.
//
// Semantics:
//   - An undefined or empty filter matches every form.
//   - Values inside one part (types, states, names) are ORed together.
//   - The three parts are ANDed together.
//   - Names use case-insensitive WHOLE-NAME globs: '*' matches any sequence,
//     '?' matches exactly one character, and a backslash escapes the next
//     character. A pattern without wildcards is an exact, case-insensitive
//     match.

export type FormKind = 'main' | 'quickcreate';
export type FormState = 'active' | 'inactive';
export type FormFilter = {
  types?: readonly FormKind[];
  states?: readonly FormState[];
  names?: readonly string[];
};

/** Dataverse `systemform.type` values for the supported form kinds. */
export const formKindValues: Readonly<Record<FormKind, 2 | 7>> =
  Object.freeze({ main: 2, quickcreate: 7 } as const);

/** Dataverse `systemform.formactivationstate` values for the form states. */
export const formStateValues: Readonly<Record<FormState, 0 | 1>> =
  Object.freeze({ active: 1, inactive: 0 } as const);

/** Canonical order of the supported form kinds. */
export const formKinds: readonly FormKind[] = Object.freeze(['main', 'quickcreate'] as const);

/** Canonical order of the supported form states. */
export const formStates: readonly FormState[] = Object.freeze(['active', 'inactive'] as const);

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Compile a whole-name glob into an anchored, case-insensitive regular
 * expression. '*' matches any sequence (including empty), '?' matches exactly
 * one character, and a backslash escapes the following character so that '*',
 * '?' and other metacharacters can be matched literally.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = '^';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '\\') {
      index += 1;
      const escaped = pattern[index];
      source += escaped === undefined ? '\\\\' : escapeRegExp(escaped);
    } else if (char === '*') {
      source += '[\\s\\S]*';
    } else if (char === '?') {
      source += '[\\s\\S]';
    } else {
      source += escapeRegExp(char);
    }
  }
  source += '$';
  return new RegExp(source, 'iu');
}

/**
 * Build a predicate for the given name patterns. Patterns are ORed together.
 * An undefined or empty pattern list matches every name.
 */
export function formNameMatcher(patterns: readonly string[] | undefined): (name: string) => boolean {
  const regexps = (patterns ?? [])
    .filter((pattern): pattern is string => typeof pattern === 'string' && pattern !== '')
    .map(globToRegExp);
  if (!regexps.length) return () => true;
  return (name: string) => regexps.some(regexp => regexp.test(name));
}

/** True when the filter carries no constraint and therefore matches everything. */
export function isFormFilterEmpty(filter: FormFilter | undefined): boolean {
  if (!filter) return true;
  const hasTypes = (filter.types?.length ?? 0) > 0;
  const hasStates = (filter.states?.length ?? 0) > 0;
  const hasNames = (filter.names ?? []).some(name => typeof name === 'string' && name.trim() !== '');
  return !hasTypes && !hasStates && !hasNames;
}

function normalizeEnum<T extends string>(
  values: readonly string[] | undefined,
  allowed: readonly T[],
): T[] | undefined {
  if (!values?.length) return undefined;
  const allowedSet = new Set<string>(allowed);
  const result = new Set<T>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const normalized = value.trim().toLowerCase();
    if (allowedSet.has(normalized)) result.add(normalized as T);
  }
  return result.size ? [...result].sort(compare) : undefined;
}

function normalizeNames(names: readonly string[] | undefined): string[] | undefined {
  if (!names?.length) return undefined;
  // Dedupe case-insensitively while keeping a deterministic, case-preserving
  // representative (the lexicographically smallest spelling).
  const best = new Map<string, string>();
  for (const value of names) {
    if (typeof value !== 'string') continue;
    const name = value.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = best.get(key);
    if (existing === undefined || compare(name, existing) < 0) best.set(key, name);
  }
  if (!best.size) return undefined;
  return [...best.values()].sort((left, right) =>
    compare(left.toLowerCase(), right.toLowerCase()) || compare(left, right));
}

/**
 * Trim, lowercase types and states, dedupe names case-insensitively, and sort
 * every part deterministically. Returns undefined when the filter is empty so
 * that unfiltered sources serialize exactly as before.
 */
export function normalizeFormFilter(filter: FormFilter | undefined): FormFilter | undefined {
  if (!filter) return undefined;
  const types = normalizeEnum(filter.types, formKinds);
  const states = normalizeEnum(filter.states, formStates);
  const names = normalizeNames(filter.names);
  if (!types && !states && !names) return undefined;
  return {
    ...(types ? { types } : {}),
    ...(states ? { states } : {}),
    ...(names ? { names } : {}),
  };
}

/**
 * Match a single form against a filter. Values within a part are ORed; the
 * parts are ANDed. An undefined or empty filter matches everything. A form
 * whose state is neither active (1) nor inactive (0) only matches when the
 * filter has no state constraint.
 */
export function formFilterMatches(
  filter: FormFilter | undefined,
  form: { kind: FormKind; state: number; name: string },
): boolean {
  const normalized = normalizeFormFilter(filter);
  if (!normalized) return true;
  if (normalized.types && !normalized.types.includes(form.kind)) return false;
  if (normalized.states) {
    const state: FormState | undefined =
      form.state === 1 ? 'active' : form.state === 0 ? 'inactive' : undefined;
    if (state === undefined || !normalized.states.includes(state)) return false;
  }
  if (normalized.names && !formNameMatcher(normalized.names)(form.name)) return false;
  return true;
}

function sameMembers(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
  caseInsensitive = false,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.length !== right.length) return false;
  return left.every((value, index) =>
    caseInsensitive ? value.toLowerCase() === right[index].toLowerCase() : value === right[index]);
}

/** Compare two filters by their normalized forms. */
export function formFiltersEqual(left: FormFilter | undefined, right: FormFilter | undefined): boolean {
  const a = normalizeFormFilter(left);
  const b = normalizeFormFilter(right);
  if (!a || !b) return !a && !b;
  return sameMembers(a.types, b.types) && sameMembers(a.states, b.states) &&
    sameMembers(a.names, b.names, true);
}

/**
 * A short, stable, human-readable summary of a normalized filter, for example
 * `types main|quickcreate; states active; names "Sales*"`. An empty filter is
 * described as `all forms`.
 */
export function describeFormFilter(filter: FormFilter | undefined): string {
  const normalized = normalizeFormFilter(filter);
  if (!normalized) return 'all forms';
  const parts: string[] = [];
  if (normalized.types) parts.push(`types ${normalized.types.join('|')}`);
  if (normalized.states) parts.push(`states ${normalized.states.join('|')}`);
  if (normalized.names) parts.push(`names ${normalized.names.map(name => JSON.stringify(name)).join(', ')}`);
  return parts.join('; ');
}
