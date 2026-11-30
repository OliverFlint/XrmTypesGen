# Contributing to XrmTypesGen

Use Node.js 22 or newer and run the following commands from the repository root:

```sh
npm ci
npm test
npm run smoke:pack
```

`npm test` builds the CLI and runs its tests. `npm run smoke:pack` installs the packaged CLI in a temporary project, generates declarations from a fixture, and compiles the Contact examples with `skipLibCheck: false`.

## Find the code

| Directory | What it contains |
| --- | --- |
| [`src/cli`](src/cli) | CLI options, authentication, live Dataverse reads, and managed output |
| [`src/core`](src/core) | Shared snapshot parsing and declaration generation |
| [`test/fixtures`](test/fixtures) | Synthetic snapshots for offline tests |
| [`examples/contact`](examples/contact) | Main and Quick Create form handlers |
| [`tools/pptb`](tools/pptb) | The separately packaged PPTB tool. See its [contribution guide](tools/pptb/CONTRIBUTING.md). |

## Check changes to generated types

Generate declarations from the checked-in fixture and compile the handlers:

```sh
npm run build
node dist/cli/index.js generate --snapshot-in test/fixtures/forms.snapshot.json --out examples/contact/types
npx tsc -p examples/contact
```

For live Dataverse checks, use a development environment. Keep credentials and organization-specific snapshots, declarations, or logs out of commits. Add synthetic or sanitized fixtures when a regression needs a reproducible case.

## Submit a change

Open a pull request describing the behavior you changed and how you verified it. If declarations change, include a small before-and-after example so reviewers can see the effect on consuming TypeScript projects. Update any examples or docs affected by the change.
