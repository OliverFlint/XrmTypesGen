# Form TypeScript Generator

Generate `@types/xrm` declarations for Dataverse Main and Quick Create forms through Power Platform ToolBox. The tool uses the same generator and snapshot format as the `xrmtypesgen` CLI.

## Development preview

Run `npm ci`, `npm run build`, and `npm run validate:local` in this folder. Load the tool folder in Power Platform ToolBox Desktop's developer mode to test unpublished changes. Test the VS Code host after the preview is available from the PPTB Marketplace. Run `npm run validate` after the linked README is publicly accessible to include URL checks. [Debugging in the VS Code extension](https://docs.powerplatformtoolbox.com/tool-development/debugging/vscode)

1. Open the tool with one Dataverse connection assigned.
2. Search by display or logical name. Select one solution or select multiple tables, then generate a preview. Use **Copy CLI command** to run the same scope with the v2 `xrmtypesgen` executable and your `az login` session. The command writes to `types` relative to your terminal's current directory.
3. Use the declaration grid to preview a file, review the generation log, or select files to save to a folder. Folder export preserves the `Xrm/Forms/...` tree and checks for existing declarations before writing. You can also save the complete tree as a ZIP or save a JSON snapshot to reproduce it with the CLI.

```sh
npm install --save-dev xrmtypesgen@next @types/xrm
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
```

## What this tool changes

The tool reads published form and column metadata through the connection assigned by PPTB. It writes selected declarations, a ZIP archive, or a snapshot only after you choose a local destination. Snapshots contain form and column identifiers and the Dataverse environment URL. Keep them where you would store other environment metadata. The tool has no telemetry or publisher-controlled service.

## Credits

This tool shares its implementation with [XrmTypesGen](https://github.com/OliverFlint/XrmTypesGen) by Oliver Flint under the MIT License.

## AI Assistance

AI assisted the initial tool implementation and tests. A maintainer should complete the real-host test and review gates before submitting a release.
