# XrmTypesGen v2

XrmTypesGen generates TypeScript declarations for Main and Quick Create forms in Dataverse model-driven apps. The declarations extend `@types/xrm` with typed access to attributes, controls, tabs, sections, and form headers, and export opt-in name types for compile-time validation. The generator also supports named Choice constants and optional Web API types based on complete table schemas.

This repository now contains XrmTypesGen v2, with a shared generator for the CLI and the Power Platform ToolBox tool. The v2 CLI is available as a stable npm release. See the [changelog](CHANGELOG.md) for release notes.

For the v1 source and usage instructions, see the [last v1 commit on `main`](https://github.com/OliverFlint/XrmTypesGen/tree/33c4e62872c63b1e096e2a11372c76addb472371).

## Install the v2 CLI

From your project directory with Node.js 22 or newer:

```sh
npm install --save-dev xrmtypesgen@latest @types/xrm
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

### Filter forms

Narrow the forms within the selected scope by type, state, or name. Each filter option is repeatable.

```sh
npx xrmtypesgen generate --entities contact --form-type main --form-state active --form-name "Sales*"
```

- `--form-type <main|quickcreate>` keeps only Main or Quick Create forms.
- `--form-state <active|inactive>` keeps only active or inactive forms.
- `--form-name <glob>` keeps only forms whose name matches the glob.

Form names are matched with case-insensitive whole-name globs. `*` matches any sequence of characters, `?` matches exactly one character, and a backslash escapes the next character. A pattern without wildcards is an exact case-insensitive match. Repeat an option to accept any of several patterns (the patterns are ORed); the type, state, and name filters combine with each other (ANDed) and apply within whichever of the solution, entities, or all scope you selected.

`--form-type all`, `--form-state all`, and `--form-name '*'` clear that filter. An explicit `--form-type`, `--form-state`, or `--form-name` on the command line replaces the matching array from `xrmtypesgen.config.json` instead of adding to it. The generator records the filter in the snapshot source (`snapshot.source.formFilter`) so offline replay and comparison stay consistent. A filter that matches no forms is an actionable error; with `--web-api`, generation warns and continues.

## Configure with xrmtypesgen.config.json

Put repeated options in an `xrmtypesgen.config.json` file instead of passing them on every command. The CLI discovers `xrmtypesgen.config.json` in the working directory automatically, and `--config <file>` loads a specific file instead. Add `"$schema": "./node_modules/xrmtypesgen/xrmtypesgen.config.schema.json"` so editors that understand JSON Schema validate the file and complete the property names. The [example configuration](examples/xrmtypesgen.config.json) uses synthetic placeholder values.

| Property | Type | Description |
| --- | --- | --- |
| `url` | string | Dataverse environment URL (`--url`). |
| `tenant` | string | Microsoft Entra tenant ID or verified domain (`--tenant`). |
| `clientId` | string | Microsoft Entra application (client) ID (`--client-id`). |
| `auth` | `"azure-cli"`, `"device-code"`, or `"client-secret"` | Authentication mode (`--auth`). |
| `solution` | string | Select forms in a solution by unique name (`--solution`). |
| `entities` | string[] | Select forms by table logical names (comma-separated on the command line with `--entities`). |
| `all` | boolean | Select all supported forms (`--all`). |
| `formTypes` | `("main" \| "quickcreate")[]` | Keep only Main or Quick Create forms (`--form-type`). |
| `formStates` | `("active" \| "inactive")[]` | Keep only active or inactive forms (`--form-state`). |
| `formNames` | string[] | Keep only forms whose name matches a case-insensitive whole-name glob (`--form-name`). |
| `out` | string | Declarations directory (`--out`). Defaults to `types`. |
| `snapshotIn` | string | Replay a local snapshot instead of contacting Dataverse (`--snapshot-in`). |
| `snapshotOut` | string | Also save a live metadata snapshot to a new file (`--snapshot-out`). |
| `check` | boolean | Exit with code `3` when existing output would change (`--check`). |
| `webApi` | boolean | Generate opt-in typed `Xrm.WebApi` interfaces (`--web-api`). |

Each property maps to the same command-line option. Precedence is command-line flags, then the configuration file, then the built-in defaults, including Boolean flags such as `--all`, `--check`, and `--web-api`. An explicit `--form-type`, `--form-state`, or `--form-name` on the command line replaces the corresponding `formTypes`, `formStates`, or `formNames` array from the file instead of merging with it. Existing commands that pass options directly keep working without a configuration file.

A configuration file follows the same rules as the command line:

- Set exactly one of `solution`, `entities`, or `all`.
- `check` cannot be combined with `snapshotOut`.
- `snapshotIn` cannot be combined with live options or `snapshotOut`.
- Relative paths such as `out` and `snapshotIn` resolve from the directory that contains the configuration file, not the working directory.

A configuration file holds connection and generation settings, never credentials. Do not store a client secret, password, or token in the file. For client-secret authentication, set `auth` and supply the secret through the `XRM_CLIENT_SECRET` environment variable. Device-code authentication still needs an interactive terminal, so it is not suitable for unattended runs.

`--prune` stays an explicit command-line action and is not a configuration property, because deleting stale declarations is destructive and must be requested for a specific run.

The [PPTB tool](tools/pptb) can load and save the same `xrmtypesgen.config.json`, applying the generation scope (`solution`, `entities`, or All supported forms), the form type, state, and name filters (`formTypes`, `formStates`, `formNames`), and the Web API toggle (`webApi`) through its assigned connection and preserving the other fields, so one configuration file can serve both the CLI and the tool.

### LOCAL example

Keep `xrmtypesgen.config.json` beside your TypeScript project and sign in with Azure CLI:

```json
{
  "$schema": "./node_modules/xrmtypesgen/xrmtypesgen.config.schema.json",
  "url": "https://contoso.crm.dynamics.com",
  "tenant": "00000000-0000-0000-0000-000000000000",
  "auth": "azure-cli",
  "entities": ["contact", "account"],
  "out": "types",
  "webApi": true
}
```

```sh
az login --allow-no-subscriptions
npx xrmtypesgen generate
npx xrmtypesgen generate --check
```

Command-line flags override the file, so `npx xrmtypesgen generate --out src/types` writes to `src/types` for that run.

### Filter example

Keep the same form filter in the file:

```json
{
  "$schema": "./node_modules/xrmtypesgen/xrmtypesgen.config.schema.json",
  "url": "https://contoso.crm.dynamics.com",
  "auth": "azure-cli",
  "entities": ["contact", "account"],
  "formTypes": ["main"],
  "formStates": ["active"],
  "formNames": ["Sales*"],
  "out": "types"
}
```

This selects the same forms as the command line:

```sh
npx xrmtypesgen generate --entities contact,account --form-type main --form-state active --form-name "Sales*"
```

The command-line filter replaces the matching array, so adding `--form-type quickcreate` selects Quick Create forms instead of the file's Main forms.

### CI example

For an automated run, keep the connection settings in the file and inject the client secret from your CI secret store. CI runs non-interactively: use `auth: "client-secret"` with `XRM_CLIENT_SECRET`, because device-code authentication needs an interactive terminal and Azure CLI sign-in needs an existing `az login`.

```json
{
  "$schema": "./node_modules/xrmtypesgen/xrmtypesgen.config.schema.json",
  "url": "https://contoso.crm.dynamics.com",
  "tenant": "00000000-0000-0000-0000-000000000000",
  "clientId": "11111111-1111-1111-1111-111111111111",
  "auth": "client-secret",
  "solution": "MySolution",
  "out": "types",
  "check": true
}
```

```sh
XRM_CLIENT_SECRET="$CONTOSO_CLIENT_SECRET" npx xrmtypesgen generate --check
```

## Replay a snapshot offline

Export a snapshot from the [PPTB tool](tools/pptb) or add `--snapshot-out forms.snapshot.json` to a live generation command. Replay it from a terminal without signing in to Dataverse. The snapshot records the active form filter in `source.formFilter`, so a replay regenerates the same selection without repeating the filter options.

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

The two snapshots may use different capture selectors. The diff compares the shared scope and reports a diagnostic when the selectors differ. A form or table that appears on only one side is potentially breaking or additive only when both captures could have included its table; otherwise it is informational, because the difference may only reflect the selection. A differing form filter is treated the same way: a form present on only one side because of the filter is informational rather than a confirmed addition or removal. The order of entity names and other captured collections does not matter. Comparing different environments is allowed with an informational diagnostic.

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

### Check lookup names at compile time

Each generated form namespace exports the names it captured, so a typo can fail to compile without losing the SDK fallback:

- `AttributeName`, `ControlName`, and `TabName` are unions of the names that have a form-specific overload.
- `SectionName<Tab>` lists the sections of a tab, keyed by its parent `TabName`.

Check a name inline with `satisfies` (TypeScript 4.9 or newer):

```ts
function onLoad(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
  const attribute = 'birthdate' satisfies Xrm.Ext.Forms.contact.main.Contact.AttributeName;
  const section = 'CONTACT_PREFERENCES' satisfies Xrm.Ext.Forms.contact.main.Contact.SectionName<'DETAILS_TAB'>;
  return form.getAttribute(attribute).getValue(); // Still the generated date attribute
}
```

`'birtdate' satisfies Xrm.Ext.Forms.contact.main.Contact.AttributeName` and `'CUSTOMER_DETAILS_TAB' satisfies Xrm.Ext.Forms.contact.main.Contact.SectionName<'DETAILS_TAB'>` both fail to compile, because the section belongs to a different tab. A plain annotation works on older TypeScript and does not need the `satisfies` operator:

```ts
const attribute: Xrm.Ext.Forms.contact.main.Contact.AttributeName = 'birthdate';
```

The aliases list only names that have a generated overload. A duplicate or unnamed tab, section, or control is omitted at its scope, so the SDK fallback keeps working. Checking is opt-in: existing dynamic string and index lookups are unchanged, and there is no runtime cost. The aliases themselves add no syntax newer than the other generated types; only the `satisfies` example needs TypeScript 4.9 or newer. A transpile-only tool such as esbuild or a webpack setup without type checking still needs a separate check such as `tsc --noEmit` to report these errors.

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

### Select columns with inferred results

With `--web-api`, import the optional query helper to check column names and narrow results to the selected properties.

Use the helper online with `Xrm.WebApi.online`. The default `Xrm.WebApi` can route requests to mobile offline. The helper always sends an OData `$select`, and [mobile offline collection queries](https://learn.microsoft.com/en-us/power-apps/developer/model-driven-apps/clientapi/reference/xrm-webapi/retrievemultiplerecords#unsupported-attribute-types-for-odata-query-options-in-mobile-offline) do not support some selectable columns, such as multi-select choices.

```ts
import { createQueryClient } from './types/Xrm/WebApiQuery';

const query = createQueryClient(Xrm.WebApi.online);
const contact = await query.retrieveRecord('contact', id, { select: ['firstname'] });
const page = await query.retrieveMultipleRecords('contact', { select: ['lastname'] }, 25);
```

Here `contact.firstname` and `page.entities[0].lastname` retain their generated nullability and optionality. Reading `contact.lastname` is a compile error. The helper builds the OData string and delegates to the SDK. It requires a non-empty selection. Existing string queries on `Xrm.Ext.WebApi.Client` work unchanged.

Repeating the helper call returns the first page again. To fetch the next page, pass the query string from `nextLink` to the online SDK unchanged, keeping the same page size.

```ts
if (page.nextLink) {
  const options = new URL(page.nextLink).search;
  const nextPage = await Xrm.WebApi.online.retrieveMultipleRecords('contact', options, 25);
  console.log(nextPage.entities);
}
```

## Recover interrupted generation

If the CLI reports an interrupted transaction, confirm no generator process is still using the output directory. Keep a copy of the directory and inspect `.xrmtypesgen-transaction.json`. Each entry lists the old and intended SHA-256 hashes and the backup path for a file that existed before generation.

To restore the previous output, restore verified backups for replaced or removed files. Remove a newly created file only if its hash matches the journal's `after` value. If any other content has changed, preserve it for review. After restoring the files and manifest, remove the journal, staging directory and stale lock. Rerun generation from the same source and use `--check` to verify the result.

## Contributing

See the [contribution guide](CONTRIBUTING.md) to build and test the CLI. The PPTB package has a [separate guide](tools/pptb/CONTRIBUTING.md).

XrmTypesGen is licensed under [MIT](LICENSE) and was inspired by [`@types/xrm`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/xrm) and [XrmDefinitelyTyped](https://github.com/delegateas/XrmDefinitelyTyped).
