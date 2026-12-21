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

Add `--web-api` to a CLI generation command, or select **Include typed Web API declarations** in PPTB. Then use the generated interface in your TypeScript code.

```ts
const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
const contact = await api.retrieveRecord('contact', id, '?$select=firstname');
await api.updateRecord('contact', id, { firstname: 'Ada' });
```

Web API generation reads the full column metadata for the selected tables, including tables without Main or Quick Create forms. With a solution scope it includes the solution's table components and tables of its selected forms. With `--all` it discovers tables directly from the environment. Replay uses the table schemas already stored in the snapshot, so recapture a form-scoped snapshot with `--web-api` to include tables it missed.

The interface covers supported scalar columns and uses Dataverse read, create, and update metadata. Retrieved properties are optional because the result depends on the request's projection. Lookup IDs are available on reads. Use the base API for relationship writes.

### Select columns with inferred results

With `--web-api`, import the optional query helper to check column names and narrow results to the selected properties.

```ts
import { createQueryClient } from './types/Xrm/WebApiQuery';

const query = createQueryClient(Xrm.WebApi);
const contact = await query.retrieveRecord('contact', id, { select: ['firstname'] });
const page = await query.retrieveMultipleRecords('contact', { select: ['lastname'] }, 25);
```

Here `contact.firstname` and `page.entities[0].lastname` retain their generated nullability and optionality. Reading `contact.lastname` is a compile error. The helper builds the OData string and delegates to the SDK. It requires a non-empty selection. Existing string queries on `Xrm.Ext.WebApi.Client` work unchanged.

### Filter, sort and expand

```ts
const contacts = await query.retrieveMultipleRecords('contact', {
  select: ['firstname', 'lastname'],
  filter: { donotemail: false, lastname: { operator: 'ne', value: null } },
  orderBy: { lastname: 'asc', firstname: 'asc' },
  expand: { parentcustomerid_account: { select: ['name'] } },
}, 50);

const employer = contacts.entities[0]?.parentcustomerid_account?.name;
```

Collection queries accept equality filters or explicit `eq`, `ne`, `lt`, `le`, `gt` and `ge` comparisons joined with `and`. Use unescaped strings, canonical GUIDs and ISO dates or timestamps with a time zone. Sorting follows the order of the supplied keys. Column names and values use generated read types. Dataverse determines which comparisons and sorts are available for a particular column.

Both retrieval methods support one level of `expand` with a non-empty projection per relationship. Single-valued results can be null and collection-valued results are arrays. Web API capture reads many-to-one and many-to-many metadata per table and retains both directions when both tables are in scope. Use the exact navigation property name, including case. Recapture older snapshots with `--web-api` to enable expansions. Use native query strings for more complex expressions.

## Recover interrupted generation

If the CLI reports an interrupted transaction, confirm no generator process is still using the output directory. Keep a copy of the directory and inspect `.xrmtypesgen-transaction.json`. Each entry lists the old and intended SHA-256 hashes and the backup path for a file that existed before generation.

To restore the previous output, restore verified backups for replaced or removed files. Remove a newly created file only if its hash matches the journal's `after` value. If any other content has changed, preserve it for review. After restoring the files and manifest, remove the journal, staging directory and stale lock. Rerun generation from the same source and use `--check` to verify the result.

## Contributing

See the [contribution guide](CONTRIBUTING.md) to build and test the CLI. The PPTB package has a [separate guide](tools/pptb/CONTRIBUTING.md).

XrmTypesGen is licensed under [MIT](LICENSE) and was inspired by [`@types/xrm`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/xrm) and [XrmDefinitelyTyped](https://github.com/delegateas/XrmDefinitelyTyped).
