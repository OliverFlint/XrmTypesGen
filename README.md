# XrmTypesGen

XrmTypesGen generates TypeScript declarations for Dataverse model-driven app forms. The declarations extend `@types/xrm` with typed access to form attributes, controls, tabs and sections. The v2 generator supports Main and Quick Create forms.

The v2 CLI is available as an npm preview under `next`. See the [v2 proposal](docs/README.md) for the design and [v1 migration plan](docs/implementation-plan.md#upgrade-from-v1) for changes to commands and output.

## Install the v2 preview

From your project directory with Node.js 22 or newer:

```sh
npm install --save-dev xrmtypesgen@next @types/xrm
npx xrmtypesgen --version
```

## Build from source

Use Node.js 22 or newer.

```sh
npm ci
npm test
npm run smoke:pack
node dist/cli/index.js --help
```

The PPTB package has a separate build under [`tools/pptb`](tools/pptb). Run `npm ci`, `npm run build` and `npm test` in that directory. Its [integration plan](docs/pptb-integration.md) describes the metadata connection, export workflow and release checks.

The [Contact examples](examples/contact) show how to generate and type-check Main and Quick Create form handlers using a local snapshot.

## Generate declarations

```sh
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types --check
```

The snapshot workflow runs offline. For interactive live generation, sign in with Azure CLI and use `--auth azure-cli` to reuse that session. Select a solution by unique name, one or more tables by logical name, or `--all`. [Azure CLI interactive sign-in](https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli-interactively)

```sh
az login --allow-no-subscriptions
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth azure-cli --entities account --out types
```

For a multi-tenant account, sign in to the Dataverse tenant with `az login --tenant` and select that tenant with `--tenant` when running XrmTypesGen if needed. For direct device-code sign-in, provide an Entra tenant and a public-client app registration with Dataverse delegated permission. In CI, select `--auth client-secret`, inject `XRM_CLIENT_SECRET` through the job's secret store and configure the Dataverse application user. [CLI design](docs/v2-design.md#cli-contract)

Use a fresh output folder when migrating v1 declarations. Include the generated `.d.ts` files in your project and install `@types/xrm` as a development dependency. A form event handler can use the generated `Form` type as follows.

```typescript
function onLoad(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
  form.getAttribute('birthdate')?.setValue(new Date(1990, 6, 20));
}
```

XrmTypesGen was inspired by [`@types/xrm`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/xrm) and [XrmDefinitelyTyped](https://github.com/delegateas/XrmDefinitelyTyped).

## Recover interrupted generation

If the CLI reports an interrupted transaction, confirm no generator process is still using the output directory. Keep a copy of the directory and inspect `.xrmtypesgen-transaction.json`. Each entry lists the old and intended SHA-256 hashes and the backup path for a file that existed before generation.

To restore the previous output, restore verified backups for replaced or removed files. Remove a newly created file only if its hash matches the journal's `after` value. If any other content has changed, preserve it for review. After restoring the files and manifest, remove the journal, staging directory and stale lock. Rerun generation from the same source and use `--check` to verify the result.
