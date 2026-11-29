# XrmTypesGen v2 implementation and migration plan

Build v2 on a dedicated branch in this repository. Use the existing tests and sample declarations to establish consumer behavior, then build a shared generator used by the existing CLI package and a separate PPTB tool package. Keep v1 available during preview so teams can compare generated output and roll back by pinning their previous npm version.

## Preview status

- The CLI preview is published as `xrmtypesgen@next` (`2.0.0-beta.2`) with Node 22 or newer. The `latest` tag points to v1. [npm package](https://www.npmjs.com/package/xrmtypesgen)
- Live CLI generation with Azure CLI sign-in matched the PPTB form IDs and declaration bytes for a standard table, a custom table, and a solution. Direct device-code and client-secret authentication, a fresh Azure CLI sign-in, and `--all` remain to be verified live.
- Before promoting the CLI to `latest`, record a representative v1 migration and document the tested TypeScript and `@types/xrm` versions.

## Delivery milestones

| Milestone | Work | Acceptance criteria |
| --- | --- | --- |
| 1. Offline vertical slice | Set up strict TypeScript and portable scripts. Extract small, sanitized Main and Quick Create fixtures from the existing renderer tests. Include a versioned snapshot fixture. Write the normalizer, naming logic and emitter, and run them through `generate --snapshot-in` into a temporary directory. | Generated output compiles with `skipLibCheck: false` against `@types/xrm`. A consumer fixture covers the existing Contact `Form` cast, typed date and string attributes, subgrid refresh and the tab → section → control chain. Type assertions verify inferred return types and reject wrong value types. A separate fixture reproduces the Account Information duplicate section bug and compiles with the corrected output. |
| 2. Reliable regeneration | Implement manifest ownership, preflight path checks, locking, staging, stale detection, `--check` and `--prune`. Run through fixture-based CLI tests on Windows and Linux. | Identical metadata emits identical bytes under reordered discovery inputs. An unchanged rerun leaves timestamps intact. Tests cover reserved filenames, case-only form names, repeated bindings, quotes and Unicode, renamed forms, a manually edited generated file, an unrelated file, overlapping runs, a symlink or junction, and interrupted or failed writes. `--check` detects drift without creating a directory or modifying files. Pruning after a failed or mismatched selection never proceeds. |
| 3. Live Dataverse | Implement MSAL authentication, all three selectors, paging and metadata fetches. Add fake HTTP integration cases for paging, 429 with `Retry-After`, malformed responses, 401/403, and interrupted requests. Compare layout sources on representative published forms and verify control names in the model-driven app. | In a sandbox, generate with a developer identity and an application identity. Verify the actual selected forms against independently checked form IDs for solution, tables and `--all`. Exercise inactive forms, an individually added form, a table added with all assets, a repeated binding and a custom control. Mock a multi-page selection for each query strategy used and verify the completed IDs. Take an opt-in snapshot and verify live and replay output match byte for byte. |
| 4. Preview and ship | Refresh the README and sample with real v2 commands, regenerate the sample in CI and add an upgrade guide. Install the result of `npm pack` in a clean consumer project to exercise the packaged binary, offline generation and compilation on both operating systems. Publish a prerelease under `next` after the sandbox checks. | The packed CLI supports help, version and offline generation. Document the supported Node, TypeScript and `@types/xrm` ranges from the tested matrix. Record a successful migration of at least one representative v1 consumer and review the declaration diff before publishing the new major version under `latest`. |

Land the offline slice first. Run the Dataverse layout and authentication spikes as soon as an environment is available, since either can change the adapter or the documented sign-in flow. Use credential-free tests in pull requests and run sandbox smoke checks separately. Keep fixtures small enough to review alongside expected declarations.

## PPTB delivery track

The PPTB Desktop smoke test passed on `58c2456` per the maintainer. It covered the solution and table pickers, declaration grid, syntax preview, generation log, folder export and **Copy CLI command**. Prepare the marketplace preview next. VS Code host testing follows the preview listing.

| When | Work and exit criteria |
| --- | --- |
| Milestone 1 | Build the offline slice with a webview-compatible generator. Prove that a test bundle and the CLI produce byte-identical output from one snapshot. |
| Alongside milestone 3 | Prototype the host connection, metadata paging and local saves in PPTB Desktop. Use the same sandbox forms as the CLI live work. Build the preview UI once the host can reliably return complete metadata. |
| After the shared output and host gates pass | Package and test the PPTB tool locally, then follow its marketplace release gates. Coordinate snapshot format support with the CLI. The CLI release can proceed independently of marketplace review. |
| After the PPTB preview is listed | Install the preview from the Marketplace in the VS Code extension and repeat the host acceptance checks. [Debugging in the VS Code extension](https://docs.powerplatformtoolbox.com/tool-development/debugging/vscode) |

See the [PPTB integration plan](pptb-integration.md) for the host API choices, export behavior and acceptance tests.

## Regression tests that define the contract

- Test `Form` assignability to `Xrm.FormContext`, exact return types for literal names, and preserved behavior for dynamic name, index and no-argument overloads. Include a test where an unavailable control requires null handling if the runtime evidence supports that case.
- Verify that two controls bound to one column generate a single attribute lookup and two distinct control lookups. Verify duplicate section names across different tabs resolve to the correct section types.
- Compare declaration bytes for the same snapshot across platforms. Verify expected changes to names and file paths when a form is renamed or two forms collide. Test the output action after failed source validation so an incomplete form set cannot replace a complete one.
- Run the actual packed executable through `npx` or the npm-installed shim. Assertions cover help and version side effects, usage errors, operational failures, drift and normal success.

## Upgrade from v1

| v1 usage | Proposed v2 migration |
| --- | --- |
| Flags on the root command | Add `generate`. Use `--tenant`, `--client-id` and `--out` in place of `--tenent`, `--clientid` and `--output`. Supply a tenant ID or verified domain and an explicit application ID. |
| `--username` and `--password` | For interactive use, run `az login` and select `--auth azure-cli`. For direct device-code sign-in, configure a public client and verify tenant policy permits it. |
| `--secret` on the command line | Select `--auth client-secret` and supply `XRM_CLIENT_SECRET` from the CI environment or secret store. Set up the Dataverse application user and verify its access on the chosen selector. |
| Implicit environment-wide generation or both filters | Pass `--all` for environment-wide generation. Choose one of `--solution` or `--entities` for a narrower run. |
| Existing generated folder | Generate into a new folder, compare file paths and `Form` symbols, and update renamed or newly null-checked call sites. Compile the consumer against the v2 directory with the v1 directory excluded. Switch the configured output once the consumer passes. Preserve the v2 manifest with its managed files. |

### Decisions to confirm before the stable release

| Decision | Proposed default and evidence needed |
| --- | --- |
| Form layout source | Start with `formjson`. Use `formxml` if the sandbox comparison shows it better represents the supported names and layout. Capture sanitized examples for the chosen parser. |
| Tenant policies | Azure CLI authentication passed with an existing sign-in. Verify direct device-code and client-secret authentication with dedicated sandbox app registrations. |
| Solution coverage | Begin with System Form component membership. Verify include-all behavior in Dataverse and document the observed boundary, including any forms that require explicit inclusion. |
| Typed nullability and supported type packages | Lock the behavior using runtime observations and compiler inference tests against the supported compiler and `@types/xrm` matrix. Document any call sites that need a null check or a different control name. |
