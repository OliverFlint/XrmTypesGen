# Contributing to Form TypeScript Generator

The PPTB tool is in `tools/pptb`. The declaration generator shared with the CLI is in `src/core`. Use Node.js 22 or newer for the repository build.

## Build and test

From the repository root:

```sh
npm ci
npm --prefix tools/pptb ci
npm --prefix tools/pptb run build
npm --prefix tools/pptb test
npm --prefix tools/pptb run validate:local
```

If you change the shared generator, also run `npm test` and `npm run smoke:pack` from the repository root.

For changes to the UI, connection handling, or exports, load the `tools/pptb` folder through the PPTB Desktop debug loader and try the affected workflow with a Dataverse development connection. Check both themes for visual changes. [PPTB Desktop debugging guide](https://docs.powerplatformtoolbox.com/tool-development/debugging)

## Submit a change

Open a pull request describing the issue, the change, and how you verified it. Include reproduction steps for bug fixes and screenshots from the running tool for visible changes. Use synthetic or sanitized metadata in fixtures and remove environment identifiers from screenshots, logs, and snapshots you share.
