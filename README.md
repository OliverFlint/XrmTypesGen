# XrmTypesGen v2

XrmTypesGen generates TypeScript declarations for Main and Quick Create forms in Dataverse model-driven apps. The declarations extend `@types/xrm` with typed access to attributes, controls, tabs, sections, and form headers. The generator also supports named Choice constants and optional Web API types based on complete table schemas.

This repository now contains XrmTypesGen v2, with a shared generator for the CLI and the Power Platform ToolBox tool. The v2 CLI is available as an npm preview under `beta`. See the [changelog](CHANGELOG.md) for release notes.

For the v1 source and usage instructions, see the [last v1 commit on `main`](https://github.com/OliverFlint/XrmTypesGen/tree/33c4e62872c63b1e096e2a11372c76addb472371).

## Install the v2 preview

From your project directory with Node.js 22 or newer:

```sh
npm install --save-dev xrmtypesgen@beta @types/xrm
npx xrmtypesgen --version
```

## Generate declarations

Sign in with Azure CLI and replace `https://example.crm.dynamics.com` with your Dataverse environment URL. [Azure CLI interactive sign-in](https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli-interactively)

```sh
az login --allow-no-subscriptions
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth azure-cli --entities contact --out types
```

Choose one live scope per command:

- `--entities contact,account` selects tables by logical name.
- `--solution MySolution` selects a solution by unique name.
- `--all` selects all supported forms in the environment.

For a multi-tenant account, sign in to the Dataverse tenant with `az login --tenant` and pass `--tenant` to XrmTypesGen if needed. The [Contact examples](examples/contact) show complete commands for Azure CLI, direct device-code, and CI client-secret authentication. Run `npx xrmtypesgen generate --help` for all options.

## Replay a snapshot offline

Export a snapshot from the [PPTB tool](tools/pptb) or add `--snapshot-out forms.snapshot.json` to a live generation command. Replay it from a terminal without signing in to Dataverse.

```sh
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types --check
```

`--check` exits with code `3` if the output needs updating. Use a separate output folder for each environment and scope, and start with a fresh folder when migrating v1 declarations. The CLI tracks the files it owns in `.xrmtypesgen.json`.

## Compare snapshots offline

Compare two saved metadata snapshots to see changes that may affect TypeScript consumers. The command reads only the two files: it does not connect to Dataverse, generate declarations, or change the output folder or manifest.

```sh
npx xrmtypesgen snapshot diff before.json after.json
npx xrmtypesgen snapshot diff before.json after.json --json --fail-on-breaking
```

The two snapshots may use different capture selectors. The diff compares the shared scope and reports a diagnostic when the selectors differ. A form or table that appears on only one side is potentially breaking or additive only when both captures could have included its table; otherwise it is informational, because the difference may only reflect the selection. The order of entity names and other captured collections does not matter. Comparing different environments is allowed with an informational diagnostic.

The diff matches Main and Quick Create forms by GUID and compares their named tabs, sections, controls (including headers and captured Quick View children), and bound attributes. It also compares captured table columns, column types, numeric Choice values, localized Choice labels, lookup targets, business process fields, and Web API read, create, and update flags.

- **Potentially breaking:** confirmed removals, column type changes, changed control bindings, narrower Choice or lookup sets, and Web API capabilities changing from `true` to `false`.
- **Additive:** confirmed additions, such as a new column, Choice value, or lookup target, and Web API capabilities changing from `false` to `true`.
- **Informational:** an omitted Quick View capture is not the same as an explicit empty child list. Version 1 snapshots do not record whether both captures included full table coverage, so a schema-only table appearing on one side or a table disappearing from capture does not establish a change to Dataverse table membership. A form or table whose table is outside the shared capture scope is likewise informational. Duplicate or unnamed layout entries may not be individually matchable; losing a unique typed lookup to a duplicate name is still potentially breaking.

Choice labels reflect the locale of the user who captured the snapshot. A confirmed label change or removal is potentially breaking because it may affect the names exported by `Xrm/Choices.ts` without changing numeric values. A change can come from a different capture language rather than a Dataverse customization, so use the same capture language when comparing Choice constants. The report describes captured metadata, not runtime permissions or a guarantee that consuming code compiles. Use `generate --check` separately to check whether generated files need updating.

The default output is a readable report. `--json` prints a versioned report with these fields:

| Field | Meaning |
| --- | --- |
| `version` | Report format version, currently `1`. |
| `changes` | Each change has a machine-readable `code`, an `impact` (`potentially-breaking`, `additive`, or `informational`), a `location` array of string or number segments, a human-readable `message`, and optional `before` and `after` JSON values. For example, `["tables", "contact", "attributes", "statuscode", "options", 1]` identifies Choice value `1`. Forms are located by GUID; `-1` under `tabs` or `sections` identifies an unnamed group, not an array index. |
| `diagnostics` | Array of explanatory strings, such as a cross-environment notice or a capture-scope difference. |
| `summary` | Counts of changes by impact: `potentiallyBreaking`, `additive`, and `informational`. Diagnostics are not counted as changes. |

| Exit code | Meaning |
| --- | --- |
| `0` | Comparison succeeded. Differences alone do not cause failure by default. |
| `3` | `--fail-on-breaking` was set and the report contains at least one potentially breaking change. The report is still printed. |
| `2` | Invalid command usage, such as a missing path or unknown option. |
| `1` | Comparison failed, for example because a snapshot could not be read or parsed. |

## Use the generated types

Include the generated `.d.ts` files in your TypeScript project. Use the namespace from the declaration for the form you’re working with.

```typescript
function getContactBirthdate(context: Xrm.Events.EventContext): Date | null {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
  return form.getAttribute('birthdate')?.getValue() ?? null;
}
```

For handlers that use generated types for Main and Quick Create forms, see the [Contact example source](examples/contact).

For Choice and Choices columns, the generated attribute types accept only the numeric option values in the captured Dataverse metadata. The same types are available through `getAttribute()` on the native controls. Recapture older snapshots to include option values.

When the snapshot includes localized option labels, the generator also writes an importable TypeScript module at `Xrm/Choices.ts`. For example, `choices.contact.preferredcontactmethodcode.Email` is the numeric Dataverse option value. The module uses the labels captured for the connected user and adds suffixes where generated names collide.

Form header controls are available through the same named lookups as body controls. Main forms also expose nullable `header_process_…` lookups for columns found in captured business process stages.

## Generate typed Web API interfaces

Add `--web-api` to a CLI generation command, or select **Include typed Web API declarations** in PPTB. The generator writes `Xrm/WebApi.d.ts`, and you can use the generated interface in your TypeScript code.

```ts
const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
const contact = await api.retrieveRecord('contact', id, '?$select=firstname');
await api.updateRecord('contact', id, { firstname: 'Ada' });
const page = await api.retrieveMultipleRecords('contact', '?$select=firstname', 50);
const firstName = page.entities[0]?.firstname;
```

`retrieveMultipleRecords` types each row using the selected table and returns a page result with `entities` and an optional `nextLink` that is only present when more pages exist. To read the next page, pass the query part of `nextLink` back as `options` with the same page size, as the [Contact examples](examples/contact) show. `deleteRecord(table, id)` checks the table name and preserves the SDK return type. Dataverse enforces delete permissions at runtime.

Web API generation reads the full column metadata for the selected tables, including tables without Main or Quick Create forms. With a solution scope it includes the solution's table components and tables of its selected forms. With `--all` it discovers tables directly from the environment. Replay uses the table schemas already stored in the snapshot, so recapture a form-scoped snapshot with `--web-api` to include tables it missed.

The interface covers supported scalar columns and uses Dataverse read, create, and update metadata. Retrieved properties are optional because the result depends on the request's projection. Lookup IDs are available on reads. Use the base API for relationship writes and expanded records.

## Recover interrupted generation

If the CLI reports an interrupted transaction, confirm no generator process is still using the output directory. Keep a copy of the directory and inspect `.xrmtypesgen-transaction.json`. Each entry lists the old and intended SHA-256 hashes and the backup path for a file that existed before generation.

To restore the previous output, restore verified backups for replaced or removed files. Remove a newly created file only if its hash matches the journal's `after` value. If any other content has changed, preserve it for review. After restoring the files and manifest, remove the journal, staging directory and stale lock. Rerun generation from the same source and use `--check` to verify the result.

## Contributing

See the [contribution guide](CONTRIBUTING.md) to build and test the CLI. The PPTB package has a [separate guide](tools/pptb/CONTRIBUTING.md).

XrmTypesGen is licensed under [MIT](LICENSE) and was inspired by [`@types/xrm`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/xrm) and [XrmDefinitelyTyped](https://github.com/delegateas/XrmDefinitelyTyped).
