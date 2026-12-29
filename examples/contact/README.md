# Contact form examples

## Run the example offline

From the repository root, use the generator from this checkout with the [synthetic Contact snapshot](../../test/fixtures/contact-example.snapshot.json). The fixture mirrors the form and column names used by the examples.

```sh
npm ci
npm run build
npm --prefix examples/contact run generate:webapi
npm --prefix examples/contact run generate:webapi -- --check
npm --prefix examples/contact run check
```

From `examples/contact`, run `npm run generate:webapi` after building the CLI at the repository root. This generates both the form types and the Web API types needed to check every example.

To replay your own capture, save it locally as `forms.snapshot.json` and run `npm run generate:live`. Use a fresh output directory when switching between the synthetic fixture and live metadata.

The snapshot also generates `types/Xrm/Choices.ts`, which exports `choices.contact.preferredcontactmethodcode.Email`.

| Example | What it demonstrates |
| --- | --- |
| [Main form](contact.ts) | Typed string, date, lookup, and Boolean values. The mobile phone control is resolved within its section because the form contains multiple controls with that name. |
| [Main form controls](contact.ts) | The owner header control, Entitlement subgrid, and the customer quick view's email control. |
| [Choice](contact.ts) | The preferred contact method's typed option values and the options its control currently displays at runtime. |
| [Lookup targets](contact.ts) | The parent customer lookup accepts the `account` and `contact` logical names. The same targets type the control's entity methods and the attribute's lookup values. |
| [Related controls](contact.ts) | Named lookups through `data.entity.attributes` and `attribute.controls`, the subgrid table name, and a named control inside a quick view after its data loads. |
| [Base collection methods](contact.ts) | Dynamic names, numeric indexes, unfiltered collections, and predicate-based lookups. |
| [Lookup name types](contact.ts) | Compile-time checks for attribute, control, tab, and tab-scoped section names using inline `satisfies` or a plain annotation, including rejected invalid names. |
| [Quick Create form](quick-create.ts) | The separate Quick Create form type, with named attribute and nested control lookups, including its name types. |
| [Web API module](webapi.ts) | Retrieve selected Contact fields, create a contact with a named Choice value, and set or clear a mobile number. The exported functions call `Xrm.WebApi` when invoked in a model-driven app. |

`npm run smoke:pack` compiles these examples against a [synthetic test snapshot](../../test/fixtures/contact-example.snapshot.json) and checks that TypeScript rejects invalid choice values. It runs without live environment metadata.

## Generate from a live Dataverse environment

From your project directory with Node.js 22 or newer, install the v2 CLI and its declaration dependency:

```sh
npm install --save-dev xrmtypesgen@latest @types/xrm
```

If you're using this example from the XrmTypesGen checkout, run `npm ci` in `examples/contact` to install the locked dependencies.

Choose one of the authentication methods below and replace `example.crm.dynamics.com` with your Dataverse environment URL.

### Azure CLI sign-in

```sh
az login --allow-no-subscriptions
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth azure-cli --entities contact --out types
```

### Device-code sign-in

Use an Entra app registration with public client flows enabled and the Dataverse delegated `user_impersonation` permission. Replace the example tenant and client ID, run the command in an interactive terminal, and follow the sign-in prompt.

```sh
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth device-code --tenant contoso.onmicrosoft.com --client-id 11111111-1111-1111-1111-111111111111 --entities contact --out types
```

### Client-secret authentication

For CI, use the Entra app registration associated with a Dataverse application user that can read the required metadata. Replace the example tenant and client ID, and inject `XRM_CLIENT_SECRET` from your CI secret store before running the command.

```sh
npx xrmtypesgen generate --url https://example.crm.dynamics.com --auth client-secret --tenant contoso.onmicrosoft.com --client-id 22222222-2222-2222-2222-222222222222 --entities contact --out types
```

These commands generate declarations for the Contact Main and Quick Create forms available in that environment. Use a separate output directory for live metadata if you also run the synthetic example. Match your event handlers to the form, control, and column names in your environment.

Replace `--entities contact` with `--solution MySolution` or `--all` to change the scope. Narrow the selection with repeatable `--form-type`, `--form-state`, and `--form-name` filters; for example, `--form-type main --form-state active --form-name "Sales*"` keeps active Main forms whose name matches the case-insensitive whole-name glob `Sales*`. Add `--snapshot-out contact.live.snapshot.json` to save live metadata for offline replay. With the same selection and output directory, `--prune` removes stale files owned by that selection.
