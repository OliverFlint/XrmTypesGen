export type ReportLocation = readonly (string | number)[];

const displayControls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Escape control and formatting characters so captured metadata cannot change how a report is displayed. */
export function escapeDisplayText(value: string): string {
  return value.replace(displayControls, character =>
    character.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
}

/** Render a change location as an unambiguous path such as `$["tables"]["contact"]["attributes"]`. */
export function formatLocation(location: ReportLocation): string {
  return '$' + location.map(part => `[${escapeDisplayText(JSON.stringify(part))}]`).join('');
}

/** Describe an unknown error for display without exposing unescaped control characters. */
export function describeError(error: unknown, fallback = 'Unexpected failure.'): string {
  return error instanceof Error ? escapeDisplayText(error.message) : fallback;
}
