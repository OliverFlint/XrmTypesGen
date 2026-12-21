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

  fs.copyFileSync(path.join(repository, 'test/fixtures/contact-example.snapshot.json'), path.join(workspace, 'forms.json'));
  // Enrich only the synthetic packaged consumer, leaving the form example unchanged.
  const input = JSON.parse(fs.readFileSync(path.join(workspace, 'forms.json'), 'utf8'));
  const readOnly = { read: true, create: false, update: false };
  input.source.selection.names.push('organization');
  input.tables.push({ name: 'organization', attributes: [
    { name: 'name', kind: 'String', webApi: readOnly },
    { name: 'organizationid', kind: 'Uniqueidentifier', webApi: readOnly },
  ] });
  const contact = input.tables[0];
  contact.navigation = [
    { name: 'Parent_Org', target: 'organization', collection: false },
    { name: 'children', target: 'contact', collection: true },
  ];
  for (const column of contact.attributes) {
    if (['ownerid', 'birthdate', 'donotemail'].includes(column.name)) column.webApi = readOnly;
  }
  fs.writeFileSync(path.join(workspace, 'forms.json'), JSON.stringify(input));
  cli('generate', '--snapshot-in', 'forms.json');
  assert(!fs.existsSync(path.join(workspace, 'types/Xrm/WebApi.d.ts')));
  assert(!fs.existsSync(path.join(workspace, 'types/Xrm/WebApiQuery.ts')));
  cli('generate', '--snapshot-in', 'forms.json', '--web-api');
  cli('generate', '--snapshot-in', 'forms.json', '--web-api', '--check');
  const ts = require('typescript');
  const source = fs.readFileSync(path.join(workspace, 'types/Xrm/WebApiQuery.ts'), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const modulePath = path.join(workspace, 'query.cjs');
  fs.writeFileSync(modulePath, compiled.outputText);
  const query = require(modulePath).createQueryClient({
    retrieveRecord: (...args) => args,
    retrieveMultipleRecords: (...args) => args,
  });
  assert.deepEqual(query.retrieveRecord('contact', 'id', { select: ['firstname', 'lastname'] }),
    ['contact', 'id', '?$select=firstname,lastname']);
  assert.deepEqual(query.retrieveMultipleRecords('contact', { select: ['mobilephone'] }, 25),
    ['contact', '?$select=mobilephone', 25]);

  const id = '11111111-2222-3333-4444-555555555555';
  assert.deepEqual(query.retrieveMultipleRecords('contact', {
    select: ['firstname'],
    filter: {
      lastname: "O'Brien & Co+#", donotemail: false, preferredcontactmethodcode: 2,
      birthdate: { operator: 'ge', value: '2000-01-01' }, _ownerid_value: id, mobilephone: null,
    },
    orderBy: { lastname: 'asc', firstname: 'desc' },
    expand: { Parent_Org: { select: ['name'] }, children: { select: ['firstname', 'lastname'] } },
  }, 50), ['contact',
    "?$select=firstname&$filter=lastname eq 'O''Brien%20%26%20Co%2B%23' and donotemail eq false" +
    ' and preferredcontactmethodcode eq 2 and birthdate ge 2000-01-01 and _ownerid_value eq ' + id +
    ' and mobilephone eq null&$orderby=lastname asc,firstname desc' +
    '&$expand=Parent_Org($select=name),children($select=firstname,lastname)', 50]);
  assert.throws(() => query.retrieveMultipleRecords('contact', {
    select: ['firstname'], filter: { _ownerid_value: 'bad' },
  }), /Invalid GUID/);
  assert.throws(() => query.retrieveMultipleRecords('contact', {
    select: ['firstname'], filter: { birthdate: 'yesterday' },
  }), /Invalid ISO date/);

  const declarations = path.join(workspace, 'types/Xrm/Forms/contact/main/Contact.d.ts');
  const quickCreate = path.join(workspace, 'types/Xrm/Forms/contact/quickcreate/ContactQuickCreate.d.ts');
  assert(fs.existsSync(declarations));
  assert(fs.existsSync(quickCreate));
  const schema = JSON.parse(fs.readFileSync(path.join(workspace, 'forms.json'), 'utf8'));
  schema.forms = [];
  fs.writeFileSync(path.join(workspace, 'schema.json'), JSON.stringify(schema));
  cli('generate', '--snapshot-in', 'schema.json', '--web-api', '--out', 'schema-types');
  assert.equal(
    fs.readFileSync(path.join(workspace, 'schema-types/Xrm/WebApi.d.ts'), 'utf8'),
    fs.readFileSync(path.join(workspace, 'types/Xrm/WebApi.d.ts'), 'utf8'),
  );
  assert(!fs.existsSync(path.join(workspace, 'schema-types/Xrm/Forms')));

  for (const file of ['contact.ts', 'quick-create.ts', 'webapi.ts', 'tsconfig.json']) {
    fs.copyFileSync(path.join(repository, 'examples/contact', file), path.join(workspace, file));
  }
  fs.writeFileSync(path.join(workspace, 'type-check.ts'), `
declare const context: Xrm.Events.EventContext;
import { choices } from './types/Xrm/Choices';
const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
const value: Xrm.FormContext = form;
form.getAttribute('birthdate')?.setValue(new Date());
// @ts-expect-error Date attributes reject strings.
form.getAttribute('birthdate')?.setValue('incorrect');
const method = form.ui.tabs.get('DETAILS_TAB').sections.get('CONTACT_PREFERENCES').controls.get('preferredcontactmethodcode');
// @ts-expect-error The value is absent from the single-select column.
method.getAttribute().setValue(100000000);
// @ts-expect-error The value is absent from the multi-select column.
form.getAttribute('sample_interests').setValue([2]);
// @ts-expect-error Unknown custom controls require narrowing.
form.getControl('sample_custom').setDisabled(true);
form.getControl('header_mobilephone').getAttribute().setValue('123');
form.getAttribute('mobilephone').controls.get('header_mobilephone').setDisabled(false);
const processPhone: Xrm.Controls.StringControl | null = form.getControl('header_process_mobilephone');
// @ts-expect-error The process flow control can be unavailable.
form.getControl('header_process_mobilephone').setDisabled(false);
method.getAttribute().setValue(choices.contact.preferredcontactmethodcode.Email);
const api: Xrm.Ext.WebApi.Client = Xrm.WebApi;
api.retrieveRecord('contact', 'id', '?$select=mobilephone').then(record => {
  const phone: string | null | undefined = record.mobilephone;
});
api.createRecord('contact', { firstname: 'Ada', preferredcontactmethodcode: choices.contact.preferredcontactmethodcode.Email });
api.updateRecord('contact', 'id', { mobilephone: '123' });
// @ts-expect-error Tables outside the captured scope are excluded.
api.retrieveRecord('account', 'id');
// @ts-expect-error The data uses the column wire type.
api.updateRecord('contact', 'id', { mobilephone: 123 });
form.ui.tabs.get('SUMMARY_TAB').sections.get('CUSTOMER_DETAILS_TAB').controls.get('subgrid_Entitlement').refresh();
import { createQueryClient } from './types/Xrm/WebApiQuery';
const query = createQueryClient(Xrm.WebApi);
query.retrieveRecord('contact', 'id', { select: ['firstname'] }).then(row => {
  const name: string | null | undefined = row.firstname;
  // @ts-expect-error Only selected columns are available.
  row.lastname;
});
query.retrieveMultipleRecords('contact', { select: ['lastname'] }, 10).then(page => {
  const name: string | null | undefined = page.entities[0].lastname;
  // @ts-expect-error Collection results respect the projection too.
  page.entities[0].firstname;
});
// @ts-expect-error Misspelled column.
query.retrieveRecord('contact', 'id', { select: ['firstnme'] });
// @ts-expect-error Empty selections are invalid.
query.retrieveMultipleRecords('contact', { select: [] });
// @ts-expect-error Unknown table.
query.retrieveRecord('account', 'id', { select: ['firstname'] });
query.retrieveMultipleRecords('contact', {
  select: ['firstname'],
  filter: { preferredcontactmethodcode: choices.contact.preferredcontactmethodcode.Email, donotemail: false },
  orderBy: { lastname: 'asc' },
  expand: { Parent_Org: { select: ['name'] }, children: { select: ['mobilephone'] } },
}).then(page => {
  const row = page.entities[0];
  const parent: string | null | undefined = row.Parent_Org?.name;
  const phone: string | null | undefined = row.children?.[0].mobilephone;
  // @ts-expect-error Expanded rows are also projected.
  row.Parent_Org?.organizationid;
  // @ts-expect-error Collection-valued relationships return arrays.
  row.children?.mobilephone;
  // @ts-expect-error Filtering on a column does not select it.
  row.donotemail;
});
query.retrieveRecord('contact', 'id', { select: ['lastname'], expand: { Parent_Org: { select: ['name'] } } })
  .then(row => row.Parent_Org?.name);
// @ts-expect-error Choice values are constrained.
query.retrieveMultipleRecords('contact', { select: ['firstname'], filter: { preferredcontactmethodcode: 99 } });
// @ts-expect-error Boolean comparison requires a boolean or null.
query.retrieveMultipleRecords('contact', { select: ['firstname'], filter: { donotemail: { operator: 'ne', value: 'yes' } } });
// @ts-expect-error Unknown filter column.
query.retrieveMultipleRecords('contact', { select: ['firstname'], filter: { name: 'Ada' } });
// @ts-expect-error Unknown sort column.
query.retrieveMultipleRecords('contact', { select: ['firstname'], orderBy: { name: 'asc' } });
// @ts-expect-error Invalid sort direction.
query.retrieveMultipleRecords('contact', { select: ['firstname'], orderBy: { firstname: 'down' } });
// @ts-expect-error Navigation names are case-sensitive.
query.retrieveRecord('contact', 'id', { select: ['firstname'], expand: { parent_org: { select: ['name'] } } });
// @ts-expect-error Cannot select columns from the source table on the related table.
query.retrieveRecord('contact', 'id', { select: ['firstname'], expand: { Parent_Org: { select: ['lastname'] } } });
// @ts-expect-error Tables without captured relationships have no valid expansion.
query.retrieveRecord('organization', 'id', { select: ['name'], expand: { unknown: { select: ['name'] } } });
// @ts-expect-error A single-record request cannot be ordered.
query.retrieveRecord('contact', 'id', { select: ['firstname'], orderBy: { lastname: 'asc' } });
`);
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--project', workspace,
    '--typeRoots', path.join(repository, 'node_modules/@types'),
  ], { cwd: workspace, stdio: 'inherit' });
  console.log('Packed CLI generated declarations that passed strict consumer type checking.');
} finally {
  fs.rmSync(workspace, { recursive: true, force: true });
}
