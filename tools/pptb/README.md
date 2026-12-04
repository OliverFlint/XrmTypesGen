# Form TypeScript Generator

Generate TypeScript declarations for Dataverse **Main** and **Quick Create** forms in Power Platform ToolBox. The declarations extend `@types/xrm` with typed attributes, controls, tabs, sections, and form headers. The tool shares its generator and snapshot format with the `xrmtypesgen` CLI.

## Install and connect

1. In Power Platform ToolBox Desktop, search the Marketplace for **Form TypeScript Generator** and install it.
2. Open the tool and assign one Dataverse connection with permission to read form and column metadata.

PPTB Desktop 1.2.7 or later is required. [PPTB installation guide](https://docs.powerplatformtoolbox.com/tool-installation)

## Generate and export

1. Choose **Solution** to select one solution or **Tables** to select one or more tables. Search by display name or by the solution unique name or table logical name.
2. Select **Generate preview**. If PPTB asks to allow the `Prefer` request header, the tool uses it to request paging annotations for form discovery.
3. Select **Preview** on a file row to inspect its TypeScript. The **Type** column identifies form declarations, Choice constants, and Web API types. Select **View log** to see generation progress and warnings.
4. Check the files you want and select **Save selected to folder**. This preserves the generated `Xrm/...` directory structure. Folder export checks for existing target files before writing and reports how many files were saved if a write fails. **Save all files as ZIP** exports the whole preview, and **Save snapshot** exports the metadata needed to regenerate it.

Solution scope includes Main and Quick Create forms listed as components of the selected solution. To use the declarations in a TypeScript project, install `@types/xrm` and include the exported `.d.ts` files in the project’s TypeScript configuration.

Select **Include typed Web API declarations** to export the optional `Xrm.Ext.WebApi.Client` interface from the full schemas of the selected tables, including tables without supported forms. For a solution, this includes its table components and the tables of its selected forms. When captured choice options have labels, the export includes an importable `Xrm/Choices.ts` module.

## Screenshots

Select generated declarations in the grid and export them to a folder.

![PPTB declaration grid with Account and Contact selected as the generation scope and one declaration selected for export](https://raw.githubusercontent.com/OliverFlint/XrmTypesGen/main/tools/pptb/screenshots/generated.png)

Open a declaration to inspect the syntax-highlighted TypeScript.

![Syntax-highlighted Account.d.ts preview showing typed attributes in PPTB Desktop](https://raw.githubusercontent.com/OliverFlint/XrmTypesGen/main/tools/pptb/screenshots/preview.png)

## Use the CLI

Save a snapshot from the preview, then install the CLI preview in your project and replay the snapshot. The CLI requires Node.js 22 or newer.

```sh
npm install --save-dev xrmtypesgen@beta @types/xrm
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
```

For live generation, use **Copy CLI command** after selecting a scope. The copied command includes the environment URL and selected solution or tables. It uses `--auth azure-cli` and writes to `types` relative to the terminal’s current directory. Sign in with `az login` and prefix the copied command with `npx` if you installed the CLI as a project dependency. [CLI authentication examples](https://github.com/OliverFlint/XrmTypesGen/tree/main/examples/contact)

## What this tool changes

- Reads published form and column metadata through the assigned PPTB connection. Dataverse access is read-only.
- Writes local declarations, a ZIP archive, or a JSON snapshot when you choose a destination. Snapshots include the Dataverse environment URL and form and column identifiers. Store them with your other environment metadata.
- Copies the CLI command to your clipboard when requested. The command contains the scope and environment URL. The tool sends no telemetry and uses no publisher-controlled service.

## Support and source

Report issues with the PPTB version, tool version, and relevant generation log entries. Remove organization-specific metadata before sharing a log or snapshot. [GitHub issues](https://github.com/OliverFlint/XrmTypesGen/issues)

## Contributing

The contribution guide covers local development, testing changes in PPTB Desktop, and submitting a pull request. [Contribution guide](https://github.com/OliverFlint/XrmTypesGen/blob/main/tools/pptb/CONTRIBUTING.md)

## License

Form TypeScript Generator shares its implementation with XrmTypesGen by Oliver Flint. The tool and shared generator are licensed under MIT. [MIT license](https://github.com/OliverFlint/XrmTypesGen/blob/main/tools/pptb/LICENSE) · [Source repository](https://github.com/OliverFlint/XrmTypesGen)

## AI Assistance

AI assisted the implementation, tests, and documentation. The maintainer tested the Desktop workflow against a Dataverse development environment.
