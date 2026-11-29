# XrmTypesGen v2 technical design

## Scope

Generate ambient `.d.ts` declarations for Main and Quick Create forms in Dataverse Online. Preserve typed attribute, control, tab and section access on top of `@types/xrm`. Support solution, table and environment-wide selection, with a reproducible offline mode for CI and for reviewing form changes. Table row models, typed Web API queries, other form kinds, business process flow controls, and declarations for the internals of embedded controls are outside the first release.

## CLI contract

```powershell
# Reuse an interactive Azure CLI sign-in
az login --allow-no-subscriptions
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth azure-cli --entities account --out types

# Sign in interactively with a configured public client
npx xrmtypesgen generate --url https://example.crm.dynamics.com --tenant contoso.onmicrosoft.com --client-id 11111111-1111-1111-1111-111111111111 --solution ContosoCore --out types

# In CI, inject XRM_CLIENT_SECRET through the job's secret store
npx xrmtypesgen generate --url https://example.crm.dynamics.com --tenant contoso.onmicrosoft.com --client-id 11111111-1111-1111-1111-111111111111 --auth client-secret --entities 'account,contact' --out types

# Generate or check declarations from previously captured metadata
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types
npx xrmtypesgen generate --snapshot-in forms.snapshot.json --out types --check
```

- Require exactly one of `--solution <unique-name>`, `--entities <logical-name,...>`, or `--all` in live mode. Trim, validate and deduplicate entity names. Include both active and inactive supported forms as in v1, using the published metadata exposed by ordinary reads. `--all` makes an environment-wide scan explicit. Define `--solution` as forms represented by System Form components in the named solution. Confirm behavior with both individually added forms and tables added with all assets. Unknown solutions, requested tables with no supported forms, and empty selections get distinct diagnostics. A table with no supported forms is a warning when the overall selection yields forms. A wholly empty selection fails without applying cleanup. [System Form reference](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/systemform) · [Solution Component reference](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/reference/entities/solutioncomponent) · [Published metadata guidance](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/best-practices/work-with-metadata/retrieve-published-metadata)
- `--out` defaults to `types`. `--snapshot-in` replaces all live options. Live `--snapshot-out <file>` optionally saves the same normalized input used by generation. Reject combinations that have no meaning, including `--check` with `--snapshot-out` or `--prune`. Snapshot mode is offline, including authentication.
- Keep root `--help` and `--version`. Put summaries and actionable diagnostics on stderr. Report form counts, changed files and stale paths. Exit `0` on success, `1` on operational or input-data failure, `2` on usage errors and `3` for drift from `--check`. Preserve cancellation exit behavior and avoid success messaging until output has completed.

## Pipeline

```text
CLI options → live Dataverse source or snapshot loader
            → validated form model → declaration and file plan
            → output writer or read-only drift check
```

| Boundary | Responsibility |
| --- | --- |
| `cli` | Parse and validate command options, choose the source and output action, and own process exit codes. |
| `auth` | Offer `--auth azure-cli` to acquire a Dataverse token from an existing Azure CLI sign-in. The default uses MSAL device-code sign-in with a tenant-specific public-client registration and Dataverse delegated `user_impersonation` consent. For unattended runs, use explicit `client-secret` mode, an environment-provided `XRM_CLIENT_SECRET`, and a Dataverse application user with a role that can read the selected metadata. Keep tokens in process memory and redact credentials from diagnostics. [Azure CLI sign-in](https://learn.microsoft.com/en-us/cli/azure/authenticate-azure-cli-interactively) · [Dataverse OAuth](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/authenticate-oauth) · [MSAL Node token acquisition](https://learn.microsoft.com/en-us/entra/msal/javascript/node/acquire-token-requests) |
| `dataverse` | Use native `fetch` and HTTPS with a normalized environment origin. Escape query values, check response status and validate required values at runtime. Use OData `@odata.nextLink` for OData queries and FetchXML paging annotations and cookies for solution queries if using FetchXML. Keep continuation requests on the configured Dataverse origin, use stable ordering and deduplicate by form ID. Fetch only relevant attribute fields once per distinct table, with bounded concurrency and a per-run memo of successful results. Use request timeouts and bounded retries for temporary failures, honoring `Retry-After` on throttling. Include sanitized status and request identifiers in errors. [OData paging](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/page-results) · [FetchXML paging](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/fetchxml/page-results?tabs=webapi) · [Dataverse service protection limits](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits) |
| `model` | Normalize the selected metadata into forms with stable IDs, table and form kind, name, available attributes, and tabs, sections and controls. Retain raw runtime names separately from generated symbols. Track control name, bound attribute and control kind independently. Reject invalid required structure with a form ID and diagnostic code. |
| `emit` | Turn the model into an in-memory plan of relative paths and declaration contents. Use a portable text emitter with centralized naming and literal escaping. Compile its output to verify declaration syntax and overload inference. |
| `output` | Compare, stage and commit the file plan. Own the manifest, locking, path validation and drift checks. |

Use one repository with a shared internal generator and two publishable packages, the existing `xrmtypesgen` CLI and a separately versioned [PPTB tool](pptb-integration.md). Keep model validation, snapshot handling and declaration planning portable to a webview. Each entry point owns its authentication, metadata transport and output action. The CLI targets Node 22 as the minimum and exercises Node 22, 24 and 26 in CI. Use strict TypeScript and portable npm scripts. Validate the chosen MSAL and TypeScript versions against the CLI matrix and exercise the bundled generator in the PPTB hosts. [Node.js release schedule](https://nodejs.org/en/about/previous-releases)

### Form layout and snapshot

Start with a narrow `formjson` adapter for the shapes already represented in the tests. Treat fixtures as evidence for those shapes and verify them with published custom forms. Compare `formjson` and `formxml` against the same forms in the live spike, including sparse forms, custom controls, headers and repeated bindings. If the JSON adapter cannot reliably recover the supported body controls, switch to an XML adapter before committing to live support. Keep one layout source in the initial release and record the decision with fixture evidence. [System Form layout fields](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/reference/systemform) · [Form customization reference](https://learn.microsoft.com/en-us/power-apps/developer/model-driven-apps/customize-entity-forms)

A snapshot is versioned JSON containing the source environment and normalized selection, per-form IDs and structure, and the attribute metadata needed to emit the selected forms. Keep those source fields consistent between live and snapshot runs so both can target the same output manifest. Exclude tokens, secrets, request headers, form scripts, labels and descriptions from the projection. Sort stable keys and use UTF-8 and LF. Validate the snapshot version, field types and reference integrity before planning output. Treat form and schema names in snapshots as organization metadata.

## Declaration contract

- Retain `Xrm.Ext.Forms.<table>.<main|quickcreate>.<form>.Form` and the existing file path for safe, uniquely named forms where possible. `Form` remains assignable to `Xrm.FormContext`. Keep literal overloads on form methods and on the existing nested collection paths. Preserve base Xrm collection operations such as numeric indexes and dynamic names. Names under `Extensions` are implementation details for v2.
- Use the attribute logical name for `getAttribute` and the verified control name for `getControl`. Retain distinct controls bound to the same column. Preserve exact runtime key strings. Derive a narrow type only where the metadata supports it. Fall back to base Xrm types with diagnostics for unknown control kinds, unresolved individual bindings and conflicting keys within the same collection. A failed table metadata request fails the run. Keep typed lookup nullability where runtime availability is uncertain, and use compile fixtures to ensure the base signatures do not erase the intended return types. Header controls get narrow overloads only where fixture and live evidence establish their names. [Microsoft `getControl` reference](https://learn.microsoft.com/en-us/power-apps/developer/model-driven-apps/clientapi/reference/controls/getcontrol) · [Controls collection reference](https://learn.microsoft.com/en-us/power-apps/developer/model-driven-apps/clientapi/reference/attributes/controls-collection)
- Plan names across the full selection. Preserve v1 namespace and filename spelling when each is legal and unambiguous. Sanitize unsafe path segments and symbols, account for Windows reserved names and case-insensitive paths, and append a stable form ID suffix to every member of a colliding group. Use the parent tab when allocating section aliases. Detect collisions again after suffixing. Report any path or namespace change and require callers to update references for renamed forms and newly introduced collisions. Emit declarations in a deterministic order without changing the meaning of overloaded names or the layout represented by the model.

## Output contract

- Build the complete plan before touching existing declarations. Validate that generated paths stay under the resolved output root, including when a filesystem entry is a symlink or junction. Use an output-local lock during mutation and refuse overlapping writers. Stage changed files on the same filesystem, await replacements and update the manifest last. Use temporary backups for rollback on handled write failures. Document interruption recovery and exercise a forced failure between file replacement and manifest commit. Atomicity applies to individual replacements. The directory can be partially updated after abrupt termination, so retain a recovery marker and recover or stop with an actionable diagnostic on the next run.
- Record manifest schema version, source and selector identity, form ID, public symbol, relative path and content hash. Bind each output root to one selection so a narrower run cannot become authoritative for a broader run. Refuse an existing file without ownership on first run into a v1 directory. Generate into a fresh directory and migrate by comparing folders. Refuse to replace or prune a managed file if it has been edited since the last successful write.
- Report stale files by default and retain their manifest entries until an explicit `--prune` removes them. Prune only files owned by the matching manifest after a complete successful selection. If a stale file would conflict with a planned path or public symbol, fail generation and show the required cleanup, or resolve the conflict in the same commit when `--prune` is present. Leave unrelated files alone. `--check` is read-only and reports missing, changed or stale declarations and missing or out-of-date manifest state. Identical reruns leave existing files and timestamps intact.
