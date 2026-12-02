const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repository = path.resolve(__dirname, '..');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'xrmtypesgen-pack-'));
const npm = process.env.npm_execpath;

function runNpm(args, cwd) {
  return execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' });
}

try {
  const [pack] = JSON.parse(runNpm(['pack', '--json', '--pack-destination', workspace], repository));
  assert(pack.files.some(file => file.path === 'dist/cli/index.js'));
  assert(pack.files.filter(file => file.path.startsWith('dist/')).every(file =>
    /^dist\/(?:cli|core)\//.test(file.path) && !file.path.includes('.test.')));
  fs.writeFileSync(path.join(workspace, 'package.json'), '{"private":true}\n');
  runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', path.join(workspace, pack.filename)], workspace);
  const cli = (...args) => runNpm(['exec', '--offline', '--', 'xrmtypesgen', ...args], workspace);
  assert.equal(cli('--version').trim(), pack.version);
  assert.match(cli('--help'), /generate/);
  assert(!fs.existsSync(path.join(workspace, 'types')));

  fs.copyFileSync(path.join(repository, 'examples/contact/forms.snapshot.json'), path.join(workspace, 'forms.json'));
  cli('generate', '--snapshot-in', 'forms.json');
  cli('generate', '--snapshot-in', 'forms.json', '--check');
  const declarations = path.join(workspace, 'types/Xrm/Forms/contact/main/Contact.d.ts');
  const quickCreate = path.join(workspace, 'types/Xrm/Forms/contact/quickcreate/ContactQuickCreate.d.ts');
  assert(fs.existsSync(declarations));
  assert(fs.existsSync(quickCreate));

  for (const file of ['contact.ts', 'quick-create.ts', 'tsconfig.json']) {
    fs.copyFileSync(path.join(repository, 'examples/contact', file), path.join(workspace, file));
  }
  fs.writeFileSync(path.join(workspace, 'type-check.ts'), `
declare const context: Xrm.Events.EventContext;
const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
const value: Xrm.FormContext = form;
form.getAttribute('birthdate')?.setValue(new Date());
// @ts-expect-error Date attributes reject strings.
form.getAttribute('birthdate')?.setValue('incorrect');
// @ts-expect-error The value is absent from the single-select column.
form.getControl('preferredcontactmethodcode').getAttribute().setValue(100000000);
// @ts-expect-error The value is absent from the multi-select column.
form.getAttribute('sample_interests').setValue([2]);
// @ts-expect-error Unknown custom controls require narrowing.
form.getControl('sample_custom').setDisabled(true);
form.ui.tabs.get('DETAILS_TAB').sections.get('description').controls.get('subgrid_Entitlement').refresh();
`);
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--project', workspace,
    '--typeRoots', path.join(repository, 'node_modules/@types'),
  ], { cwd: workspace, stdio: 'inherit' });
  console.log('Packed CLI generated declarations that passed strict consumer type checking.');
} finally {
  fs.rmSync(workspace, { recursive: true, force: true });
}
