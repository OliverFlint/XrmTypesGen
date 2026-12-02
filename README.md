# XrmTypesGen v2

XrmTypesGen generates TypeScript declarations for Main and Quick Create forms in Dataverse model-driven apps. The declarations extend `@types/xrm` with typed access to form attributes, controls, tabs, and sections.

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

## Recover interrupted generation

If the CLI reports an interrupted transaction, confirm no generator process is still using the output directory. Keep a copy of the directory and inspect `.xrmtypesgen-transaction.json`. Each entry lists the old and intended SHA-256 hashes and the backup path for a file that existed before generation.

To restore the previous output, restore verified backups for replaced or removed files. Remove a newly created file only if its hash matches the journal's `after` value. If any other content has changed, preserve it for review. After restoring the files and manifest, remove the journal, staging directory and stale lock. Rerun generation from the same source and use `--check` to verify the result.

## Contributing

See the [contribution guide](CONTRIBUTING.md) to build and test the CLI. The PPTB package has a [separate guide](tools/pptb/CONTRIBUTING.md).

XrmTypesGen is licensed under [MIT](LICENSE) and was inspired by [`@types/xrm`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/xrm) and [XrmDefinitelyTyped](https://github.com/delegateas/XrmDefinitelyTyped).
