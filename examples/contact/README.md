# Contact form examples

## Generate from a live Dataverse environment

From your project directory with Node.js 22 or newer, install the v2 preview and its declaration dependency:

```sh
npm install --save-dev xrmtypesgen@next @types/xrm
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

The command generates declarations for the Contact Main and Quick Create forms available in that environment. Use those declarations with your own event handlers and form names.
