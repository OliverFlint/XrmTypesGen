# Form TypeScript Generator

Generate TypeScript declarations for Dataverse **Main** and **Quick Create** forms in Power Platform ToolBox. The declarations extend `@types/xrm` with typed attributes, controls, tabs, sections, and form headers. The tool shares its generator and snapshot format with the `xrmtypesgen` CLI, and can compare saved snapshots offline to show what changed between captures.

## Install and connect

1. In Power Platform ToolBox Desktop, search the Marketplace for **Form TypeScript Generator** and install it.
2. Open the tool and assign one Dataverse connection with permission to read form and column metadata. The connection is only required to generate declarations; comparing two saved snapshot files works without one.

PPTB Desktop 1.2.7 or later is required. [PPTB installation guide](https://docs.powerplatformtoolbox.com/tool-installation)

## Generate and export

The workspace has two tabs: **Generated files** and **Compare snapshots**. Generation results appear on **Generated files**; snapshot comparison is on its own tab.

1. Choose **Solution** to select one solution, **Tables** to select one or more tables, or **All supported forms** to include every supported form in the environment. Search by display name or by the solution unique name or table logical name.
2. Use the **form type**, **form state**, and **form name** filter controls to narrow the selected forms. Form names are matched with case-insensitive whole-name globs, such as `Sales*`: `*` matches any sequence, `?` matches exactly one character, and a backslash escapes the next character. Selecting **All** for type or state, or `*` for name, clears that filter.
3. Select **Generate preview**. If PPTB asks to allow the `Prefer` request header, the tool uses it to request paging annotations for form discovery. The workspace switches to the **Generated files** tab.
4. Select **Preview** on a file row to inspect its TypeScript. The **Type** column identifies form declarations, Choice constants, and Web API types. Select **View log** to see generation progress and warnings.
5. Check the files you want and select **Save selected to folder**. This preserves the generated `Xrm/...` directory structure. Folder export checks for existing target files before writing and reports how many files were saved if a write fails. **Save all files as ZIP** exports the whole preview, and **Save snapshot** exports the metadata needed to regenerate it.

Solution scope includes Main and Quick Create forms listed as components of the selected solution, and **All supported forms** selects every supported form in the environment like the CLI’s `--all`. To use the declarations in a TypeScript project, install `@types/xrm` and include the exported `.d.ts` files in the project’s TypeScript configuration.

The type, state, and name controls apply within whichever scope you selected. The type, state, and name filters combine with each other (ANDed), several name patterns are ORed, and a filter that matches no forms reports an actionable error. The generator records the active filter in the snapshot source, so a replay or comparison stays consistent.

Select **Include typed Web API declarations** to export the optional `Xrm.Ext.WebApi.Client` interface from the full schemas of the selected tables, including tables without supported forms. For a solution, this includes its table components and the tables of its selected forms. When captured choice options have labels, the export includes an importable `Xrm/Choices.ts` module.

## Load and save a configuration

Save the current generation scope and options to an `xrmtypesgen.config.json` file, or load one back, with **Save configuration** and **Load configuration**.

1. Select **Save configuration** to write the current scope and options to `xrmtypesgen.config.json`. The tool saves the generation scope (`solution`, `entities`, or `all`), the form filters (`formTypes`, `formStates`, `formNames`), and the Web API toggle (`webApi`), and preserves the other fields from a previously loaded file such as `url`, `tenant`, `clientId`, `auth`, `out`, `snapshotIn`, `snapshotOut`, and `check`.
2. Select **Load configuration** and choose a file. The tool applies its generation scope, form filters, and Web API setting to the workspace. It uses the connection assigned in PPTB, so it does not use `url`, `tenant`, `clientId`, or `auth`.
3. The file uses the same format and shared validation as the CLI's `xrmtypesgen generate`, so one `xrmtypesgen.config.json` can serve both this tool and the CLI. It validates against the same [`xrmtypesgen.config.schema.json`](https://github.com/OliverFlint/XrmTypesGen/blob/main/xrmtypesgen.config.schema.json) JSON Schema, so add `"$schema"` for editor validation; unrecognised fields are rejected exactly as in the CLI.

The tool can apply an `all: true` scope and the `formTypes`, `formStates`, and `formNames` filters, and it saves them back alongside the other fields. Credentials and client secrets cannot be stored in the file, and `prune` stays a CLI-only action.

## Compare snapshots

Open the **Compare snapshots** tab to review what changed between two captures before you export. It uses the same comparison as the CLI and reads only the selected files.

1. Choose a **Baseline snapshot** file. Use a snapshot saved by this tool or by the CLI's `--snapshot-out`.
2. Compare it with another snapshot file, or check **Use current preview** to compare against the snapshot already generated in the current session. The preview option is available after a successful **Generate preview** and does not fetch metadata again.
3. Select **Compare**. The result lists each change with its impact (`potentially-breaking`, `additive`, or `informational`), a metadata location, and the before and after values where they apply. Notices appear when the two snapshots use different environments or different capture scopes.

Comparison is offline and independent of generation: comparing two saved files needs no Dataverse connection and does not change your output, manifest, or snapshot files. The baseline and target may use different capture scopes; the tool compares the shared scope and shows a diagnostic when the selectors differ, so a form or table outside the shared scope is reported as informational rather than as a removal or addition. Changed metadata codes and locations match the CLI's `xrmtypesgen snapshot diff --json` report.

## Screenshots

Select generated declarations in the grid and export them to a folder.

![PPTB declaration grid with Account and Contact selected as the generation scope and one declaration selected for export](https://raw.githubusercontent.com/OliverFlint/XrmTypesGen/main/tools/pptb/screenshots/generated.png)

Open a declaration to inspect the syntax-highlighted TypeScript.

![Syntax-highlighted Account.d.ts preview showing typed attributes in PPTB Desktop](https://raw.githubusercontent.com/OliverFlint/XrmTypesGen/main/tools/pptb/screenshots/preview.png)

## Use the CLI

Save a snapshot from the preview, then install the CLI in your project and replay the snapshot. The CLI requires Node.js 22 or newer.

```sh
npm install --save-dev xrmtypesgen @types/xrm
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
```

For live generation, use **Copy CLI command** after selecting a scope. The copied command includes the environment URL, the selected solution, tables, or `--all`, and every form type, state, and name filter you applied, for example `--form-type main --form-state active --form-name "Sales*"`. It uses `--auth azure-cli` and writes to `types` relative to the terminal’s current directory. Sign in with `az login` and prefix the copied command with `npx` if you installed the CLI as a project dependency. [CLI authentication examples](https://github.com/OliverFlint/XrmTypesGen/tree/main/examples/contact)

## What this tool changes

- Reads published form and column metadata through the assigned PPTB connection. Dataverse access is read-only.
- Writes local declarations, a ZIP archive, or a JSON snapshot when you choose a destination. Snapshots include the Dataverse environment URL and form and column identifiers. Store them with your other environment metadata.
- Reads the snapshot files you select for comparison and copies the CLI command to your clipboard when requested. The copied command contains the scope, form filters, and environment URL. The tool sends no telemetry and uses no publisher-controlled service.

## Support and source

Report issues with the PPTB version, tool version, and relevant generation log entries. Remove organization-specific metadata before sharing a log or snapshot. [GitHub issues](https://github.com/OliverFlint/XrmTypesGen/issues)

## Contributing

The contribution guide covers local development, testing changes in PPTB Desktop, and submitting a pull request. [Contribution guide](https://github.com/OliverFlint/XrmTypesGen/blob/main/tools/pptb/CONTRIBUTING.md)

## License

Form TypeScript Generator shares its implementation with XrmTypesGen by Oliver Flint. The tool and shared generator are licensed under MIT. [MIT license](https://github.com/OliverFlint/XrmTypesGen/blob/main/tools/pptb/LICENSE) · [Source repository](https://github.com/OliverFlint/XrmTypesGen)

## AI Assistance

AI assisted the implementation, tests, and documentation. The maintainer tested the Desktop workflow against a Dataverse development environment.
