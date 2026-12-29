# Changelog

## CLI 2.1.0 and PPTB 1.1.0

### Added

- Generate opt-in name types in each form namespace so consumers can validate known lookup names at compile time. `AttributeName`, `ControlName`, and `TabName` union the names that have a form-specific overload, and `SectionName<Tab>` lists a tab's sections. The aliases mirror the generated overloads, omit duplicate or unnamed entries at their scope, and leave dynamic string and index lookups unchanged. The CLI and PPTB tool share the generator, so no recapture is needed.
- Filter the forms a generation selects by type, state, and name. Repeat `--form-type <main|quickcreate>`, `--form-state <active|inactive>`, or `--form-name <glob>` on the CLI, or set `formTypes`, `formStates`, and `formNames` in `xrmtypesgen.config.json`. Form names use case-insensitive whole-name globs (`*`, `?`, and backslash escapes), several patterns are ORed, the three filters are ANDed, and they combine with the solution, `--entities`, or `--all` scope. `--form-type all`, `--form-state all`, and `--form-name '*'` clear that filter, and an explicit CLI filter replaces the matching config array. The filter is recorded in the snapshot source (`snapshot.source.formFilter`) so offline replay and comparison stay consistent; a filter that matches no forms is an actionable error, generation warns and continues when `--web-api` is set, and `snapshot diff` reports a filter-only difference on one-sided forms as informational rather than a confirmed change.
- Add an explicit **All supported forms** scope and form type, state, and name filter controls to the PPTB tool. The tool loads, applies, and saves `formTypes`, `formStates`, and `formNames` in `xrmtypesgen.config.json` and includes the active filter in the copied CLI command.

## CLI 2.0.0 and PPTB 1.0.0

### Added

- Add **Load configuration** and **Save configuration** to the PPTB tool to read and write the same `xrmtypesgen.config.json` as the CLI. Loading applies the generation scope (`solution` or `entities`) and the Web API toggle (`webApi`) through the PPTB-assigned connection, and saving preserves the other fields from a loaded file, so one configuration can serve both the CLI and the tool. Unrecognised fields are rejected by the same shared validation, an `all` scope cannot be applied in the UI, and credentials, client secrets, and `prune` remain out of the file.
- Add version-controlled `xrmtypesgen.config.json` configuration. The CLI discovers it in the working directory or loads a file named by `--config`, covering the connection, scope, output and generation options, with an `xrmtypesgen.config.schema.json` JSON Schema for editor validation. Command-line flags override the file, which overrides the built-in defaults; relative paths resolve from the config file; credentials and client secrets are never stored (use `XRM_CLIENT_SECRET`); and `--prune` stays an explicit command-line action.
- Add `xrmtypesgen snapshot diff <before.json> <after.json>` to compare two metadata snapshots offline and classify form, layout, control, column, Choice value and label, lookup target, business process field and Web API changes as potentially breaking, additive or informational. Use `--json` for a versioned report and `--fail-on-breaking` to exit `3`. The command reads only the two files and does not contact Dataverse or change output. When the two captures use different selectors it compares the shared scope and reports the difference as a diagnostic.
- Add a **Compare snapshots** tab to the PPTB tool that compares two saved snapshots or the current preview using the same comparison, with diagnostics for different environments or capture scopes. The workspace now separates **Generated files** and **Compare snapshots**, and comparing two saved files needs no connection.
- Type `retrieveMultipleRecords` and `deleteRecord` in the optional Web API declarations. The captured table types each row, and paging and the delete return type follow the SDK, so callers no longer need the untyped base API.

### Changed

- Replace the SDK `Xrm.RetrieveMultipleResult` return type with a generated `RetrieveMultipleResult<Row>` whose `nextLink` is optional, so consumers must narrow it before following a continuation. The CLI and PPTB tool share the Web API generator, so recapture snapshots to use the new paging type.

### Fixed

- Update the PPTB tool's development dependencies (`@pptb/validate` to 1.0.8 and `@pptb/types` to 1.2.9) so the transitive `tar` package moves from 7.5.24 to 8.1.12, resolving 18 Dependabot alerts. The published tool is unchanged, but installing the PPTB dev dependencies now requires Node.js 22 or newer.

## CLI 2.0.0-beta.7 and PPTB 0.1.6

### Fixed

- PPTB uses each table's numeric object type code when querying business process stages, preventing a FetchXML conversion error.
- PPTB lists `Choices.ts` and `WebApi.d.ts` by filename and identifies them as shared output in the preview.

## CLI 2.0.0-beta.6 and PPTB 0.1.5

### Added

- Generate typed form header and nullable business process flow control lookups.
- Export named Choice constants in an importable TypeScript module when the captured metadata includes option labels.
- Add opt-in Web API types for retrieving, creating, and updating records using complete table schemas, including tables without supported forms.
- Add a Contact Web API example and a synthetic fixture for offline generation and packaged CLI checks.

## CLI 2.0.0-beta.5 and PPTB 0.1.4

### Added

- Generate per-column numeric option types for single-select Choice and multi-select Choices attributes, including through their native controls.
- Type lookup entity names and values from the column's configured targets, including lookups that accept records from multiple tables.
- Add typed lookups through `data.entity.attributes` and `attribute.controls`. Known bound controls return the corresponding typed attribute from `getAttribute()`.
- Type subgrid table names and named quick-view controls, including constituent controls when the referenced layouts agree on their control class.
- Expand the [Contact example](examples/contact) with a synthetic snapshot and an `npm run generate` command.

The CLI and Power Platform ToolBox (PPTB) tool share these generator changes. Recapture older snapshots to include option values, lookup targets, subgrid table names, and quick-view layouts.

## CLI 2.0.0-beta.4

### Changed

- Updated the README to identify the project as XrmTypesGen v2 and link to the last v1 commit on `main`.

### Removed

- Removed the v2 upgrade planning documents and references to them.

## CLI 2.0.0-beta.3 and PPTB 0.1.3

### Added

- The CLI and the Power Platform ToolBox (PPTB) tool generate `Xrm.Attributes.MultiSelectOptionSetAttribute` for multi-select Choices columns and `Xrm.Controls.MultiSelectOptionSetControl` for their native form controls. Recapture older snapshots that stored these columns as `Virtual` to get the new types.

## 2.0.0-beta.2

### Added

- Generate typed attribute, control, tab, and section lookups for Main and Quick Create forms using the shared CLI and PPTB generator.
- Select forms by solution, by table, or across a Dataverse environment. Capture metadata as a snapshot and replay it offline.
- Use `generate --check` to detect declaration changes without writing files. The CLI tracks its generated files in a manifest and supports pruning stale files.

### Changed

- The v2 CLI requires Node.js 22 or newer and uses the `generate` subcommand. Use a fresh output folder when upgrading from v1.

For earlier versions, see the [repository tags](https://github.com/OliverFlint/xrm-types-gen/tags).
