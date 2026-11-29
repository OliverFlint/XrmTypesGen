# Repository review

Reviewed local `main` at `33c4e62`. The package declares version `1.0.9`.

## How v1 worked

1. [`src/index.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/src/index.ts) parses CLI arguments, signs in via ADAL, and selects forms by solution, by a comma-separated list of tables, or across the environment. A solution takes precedence when both selectors are set. The queries target Main and Quick Create forms without filtering by activation state.
2. [`src/queries.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/src/queries.ts) queries Dataverse Web API `v9.2` for form JSON and table attribute metadata. The CLI preloads one metadata response per table into `./scratch`, then retrieves it again for each form.
3. [`src/renderer.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/src/renderer.ts), [`src/template.hbs`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/src/template.hbs), and [`src/fieldtypes.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/src/fieldtypes.ts) walk the form body and map fields to `@types/xrm`. The generated declarations add typed lookups for attributes, controls, tabs and sections while retaining the Xrm API surface.
4. The CLI writes one `.d.ts` per form under `types/Xrm/Forms/<table>/<main|quickcreate>/` by default. [`sample/src/contact.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/sample/src/contact.ts) demonstrates the consumer contract with an event context, a grid, a string attribute, and a nested control.

## Findings

| Impact | Finding | Rewrite requirement |
| --- | --- | --- |
| Invalid declarations | Section aliases use the section name alone within each form. The checked-in Account Information form contains duplicate `descriptionSectionControl` and `descriptionSectionControls` aliases from sections in different tabs. | Scope helper names by their parent and type-check the generated declarations in CI. |
| Wrong control signatures | The renderer uses `DataFieldName` before `Id` for attribute and control lookups, then applies the attribute type before considering the control class. Multiple controls for one attribute can collapse into one lookup name. The template also limits traversal to body tabs and sections. | Model attributes and controls separately, verify runtime names on representative forms, and select control types from control evidence. |
| Incomplete or misleading results | Form queries consume a single response page. The requests parse JSON without checking HTTP status, and fetch failures are returned as values. The solution query interpolates the solution name inside XML attribute text. | Validate responses, paginate by query type, and let failures reach a single CLI error handler. Build and escape query values explicitly. |
| Output loss or false success | Filenames only strip spaces, while namespace names use a separate sanitizer. Duplicate or case-equivalent filenames can overwrite each other. Write callbacks discard errors, and the CLI logs `Finished!` before writes complete. Regeneration leaves obsolete declarations behind. | Plan and validate paths and symbols together, await all writes, and track ownership before offering cleanup. |
| Authentication and cache coupling | The CLI uses ADAL with password or client-secret arguments and a built-in application ID. Both entry point and queries create `./scratch` at module load. Runs in the same working directory share that cache and clear it. | Move to explicit Microsoft Entra authentication modes and an in-memory per-run metadata cache. Make `--help` and `--version` free of filesystem and network side effects. [Microsoft MSAL overview](https://learn.microsoft.com/en-us/entra/identity-platform/msal-overview) |
| Release confidence | CI targets Node 10, 12 and 14. The package engine range is `^14.21.2`. Root scripts use forward-slash executable paths that failed on Windows, while the sample build script uses Windows-style paths in an Ubuntu workflow. Existing tests cover mapping, request construction and two renderer snapshots. | Smoke-test the packed CLI on Windows and Linux, generate the consumer fixtures during CI, and test the end-to-end command. |

## Baseline checks

Local checks used Windows PowerShell, Node `22.21.1`, npm `10.9.4`, and the checked-in lockfiles. These results describe the v1 checkout. The review used local fixtures and stubs for Dataverse behavior.

| Check | Observed result |
| --- | --- |
| `npm.cmd test` and `npm.cmd run build` | Both failed on the `node_modules/.bin/...` command path before running the intended tool. |
| `node node_modules/jest/bin/jest.js --coverage --maxWorkers=4` | 4 suites, 50 tests and 2 snapshots passed. Coverage recorded 0% for `src/index.ts`. |
| `node node_modules/typescript/bin/tsc --noEmit` | Generator source compiled. |
| `node sample/node_modules/typescript/bin/tsc -p sample --noEmit` | Sample compiled with its existing `skipLibCheck: true`. |
| `node sample/node_modules/typescript/bin/tsc -p sample --noEmit --skipLibCheck false` | Four `TS2300` duplicate identifier errors in [`account/main/Information.d.ts`](https://github.com/OliverFlint/XrmTypesGen/blob/33c4e62872c63b1e096e2a11372c76addb472371/sample/types/Xrm/Forms/account/main/Information.d.ts#L1655). |
