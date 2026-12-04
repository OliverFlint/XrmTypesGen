# Changelog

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
