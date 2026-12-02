# Changelog

## Unreleased

## CLI 2.0.0-beta.3 and PPTB 0.1.3

### Added

- The CLI and the Power Platform ToolBox (PPTB) tool generate `Xrm.Attributes.MultiSelectOptionSetAttribute` for multi-select Choices columns and `Xrm.Controls.MultiSelectOptionSetControl` for their native form controls. Recapture older snapshots that stored these columns as `Virtual` to get the new types.

## 2.0.0-beta.2

### Added

- Generate typed attribute, control, tab, and section lookups for Main and Quick Create forms using the shared CLI and PPTB generator.
- Select forms by solution, by table, or across a Dataverse environment. Capture metadata as a snapshot and replay it offline.
- Use `generate --check` to detect declaration changes without writing files. The CLI tracks its generated files in a manifest and supports pruning stale files.

### Changed

- The v2 CLI requires Node.js 22 or newer and uses the `generate` subcommand. See the [v1 migration guide](docs/implementation-plan.md#upgrade-from-v1) for command and output changes.

For earlier versions, see the [repository tags](https://github.com/OliverFlint/xrm-types-gen/tags).
