import { describeError, diffSnapshots, escapeDisplayText, formatLocation, parseSnapshot } from '../../../src/core';
import type { Snapshot, SnapshotChangeImpact, SnapshotDiffReport, SnapshotDiffValue } from '../../../src/core';

export type ComparisonChange = {
  impact: SnapshotChangeImpact;
  code: string;
  location: string;
  message: string;
  before: string | null;
  after: string | null;
};

export type ComparisonView = {
  changes: ComparisonChange[];
  diagnostics: string[];
  summary: SnapshotDiffReport['summary'];
};

/** Escape control and formatting characters so captured metadata cannot change how the report is displayed. */
export const displayText = escapeDisplayText;

/** Render a report location as an unambiguous path such as `$["tables"]["contact"]["attributes"]["statuscode"]`. */
export const locationPath = formatLocation;

/** Parse snapshot text, labelling which input failed so the reader knows which file to fix. */
export function parseSnapshotText(text: string, label: string): Snapshot {
  try {
    return parseSnapshot(text);
  } catch (error) {
    throw new Error(`The ${label} snapshot could not be read: ${describeError(error)}`);
  }
}

/** Compare two snapshots with the same shared comparison the CLI uses, including its scope checks. */
export function compareSnapshots(before: Snapshot, after: Snapshot): SnapshotDiffReport {
  try {
    return diffSnapshots(before, after);
  } catch (error) {
    throw new Error(describeError(error));
  }
}

function formatValue(value: SnapshotDiffValue | undefined): string | null {
  return value === undefined ? null : displayText(JSON.stringify(value));
}

/** Flatten a report into view rows safe to render as text, without losing the machine-readable codes. */
export function comparisonView(report: SnapshotDiffReport): ComparisonView {
  return {
    changes: report.changes.map(change => ({
      impact: change.impact,
      code: change.code,
      location: locationPath(change.location),
      message: displayText(change.message),
      before: formatValue(change.before),
      after: formatValue(change.after),
    })),
    diagnostics: report.diagnostics.map(displayText),
    summary: report.summary,
  };
}
