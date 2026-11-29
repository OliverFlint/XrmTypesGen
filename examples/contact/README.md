# Contact form example

From the repository root, generate declarations from the checked-in snapshot and type-check the example. The snapshot uses synthetic metadata, so this works offline after dependencies are installed.

```sh
npm ci
npm run build
node dist/cli/index.js generate --snapshot-in test/fixtures/forms.snapshot.json --out examples/contact/types
npx tsc -p examples/contact
```

`contact.ts` shows typed access to an attribute, a subgrid, and a control in a named tab and section. The generated `types/` directory is local output.
