/// <reference types="@pptb/types" />

import { ConfigError, normalizeFormFilter, normalizeMetadata, planDeclarations, serializeSnapshot } from '../../../src/core';
import type { FormFilter, FormKind, FormState, GenerationConfig, Selection, Snapshot, SnapshotDiffReport } from '../../../src/core';
import { declarationArchive } from './archive';
import { loadConfigText, readScope, saveConfigText, withScope } from './config';
import type { ToolScope } from './config';
import { highlightDeclaration } from './declaration-highlight';
import { saveDeclarationsToFolder } from './folder-export';
import { outputLabels } from './output-labels';
import { comparisonView, compareSnapshots, parseSnapshotText } from './snapshot-compare';
import { buildCliCommand, collectMetadata, environmentOrigin, loadLookupOptions, parseSelection } from './host';
import type { Host, LookupKind, LookupOption } from './host';

function element<T extends HTMLElement>(id: string): T {
  const match = document.getElementById(id);
  if (!match) throw new Error(`Missing tool element ${id}.`);
  return match as T;
}

const connectionLabel = element('connection');
const scopeForm = element<HTMLFormElement>('scope-form');
const scopeType = element<HTMLSelectElement>('scope-type');
const search = element<HTMLInputElement>('scope-search');
const lookupOptions = element('scope-options');
const lookupHint = element('scope-hint');
const selectedItems = element('scope-selected');
const generate = element<HTMLButtonElement>('generate');
const includeWebApi = element<HTMLInputElement>('web-api');
const copyCli = element<HTMLButtonElement>('copy-cli');
const loadConfigButton = element<HTMLButtonElement>('load-config');
const saveConfigButton = element<HTMLButtonElement>('save-config');
const cancel = element<HTMLButtonElement>('cancel');
const status = element('status');
const preview = element('preview');
const rows = element<HTMLTableSectionElement>('declaration-rows');
const selectAll = element<HTMLInputElement>('select-all');
const dialog = element<HTMLDialogElement>('output-dialog');
const logButton = element<HTMLButtonElement>('view-log');
const snapshotButton = element<HTMLButtonElement>('save-snapshot');
const saveButton = element<HTMLButtonElement>('save-selected');
const archiveButton = element<HTMLButtonElement>('save-archive');
const compareBaselinePick = element<HTMLButtonElement>('compare-baseline-pick');
const compareBaselineFile = element('compare-baseline-file');
const compareTargetPick = element<HTMLButtonElement>('compare-target-pick');
const compareTargetFile = element('compare-target-file');
const compareUsePreview = element<HTMLInputElement>('compare-use-preview');
const compareRun = element<HTMLButtonElement>('compare-run');
const compareStatus = element('compare-status');
const compareOutput = element('compare-output');
const compareSummary = element('compare-summary');
const compareRows = element<HTMLTableSectionElement>('compare-rows');
const compareDiagnostics = element<HTMLUListElement>('compare-diagnostics');
const tabFiles = element<HTMLButtonElement>('tab-files');
const tabCompare = element<HTMLButtonElement>('tab-compare');
const tabList = element('tabs');
const panelFiles = element('panel-files');
const panelCompare = element('compare');
const previewEmpty = element('preview-empty');

const FORM_TYPE_CHOICES: ReadonlyArray<{ value: FormKind; input: HTMLInputElement }> = [
  { value: 'main', input: element<HTMLInputElement>('form-type-main') },
  { value: 'quickcreate', input: element<HTMLInputElement>('form-type-quickcreate') },
];
const FORM_STATE_CHOICES: ReadonlyArray<{ value: FormState; input: HTMLInputElement }> = [
  { value: 'active', input: element<HTMLInputElement>('form-state-active') },
  { value: 'inactive', input: element<HTMLInputElement>('form-state-inactive') },
];
const formNames = element<HTMLTextAreaElement>('form-names');

const toolbox = window.toolboxAPI;
const dataverse = window.dataverseAPI;

const host: Host = {
  getConnection: () => toolbox.connections.getConnection(0),
  tableMetadata: table => dataverse.getEntityMetadata(table, true, ['ObjectTypeCode'], 0),
  tableMetadataById: id => dataverse.getEntityMetadata(id, false, ['LogicalName'], 0),
  query: fetchXml => dataverse.fetchXmlQuery(fetchXml, 0, {
    Prefer: 'odata.include-annotations="Microsoft.Dynamics.CRM.fetchxmlpagingcookie,Microsoft.Dynamics.CRM.morerecords"',
  }),
  tables: () => dataverse.getAllEntitiesMetadata(['LogicalName', 'ObjectTypeCode'], 0),
  attributes: table => dataverse.getEntityRelatedMetadata(table, 'Attributes', [
    'LogicalName', 'AttributeType', 'AttributeTypeName', 'IsValidForRead', 'IsValidForCreate', 'IsValidForUpdate',
  ], 0),
  processStages: objectTypeCode => dataverse.fetchXmlQuery(
    `<fetch><entity name="processstage"><attribute name="clientdata"/><filter><condition attribute="primaryentitytypecode" operator="eq" value="${objectTypeCode}"/></filter><link-entity name="workflow" from="workflowid" to="processid"><filter><condition attribute="category" operator="eq" value="4"/><condition attribute="statecode" operator="eq" value="1"/></filter></link-entity></entity></fetch>`,
    0,
  ),
  choiceOptions: (table, name, metadataType) => dataverse.getEntityRelatedMetadata(
    table, `Attributes(LogicalName='${name}')/Microsoft.Dynamics.CRM.${metadataType}/OptionSet`, ['Options'], 0,
  ),
  lookupMetadata: (table, name) => dataverse.getEntityRelatedMetadata(
    table, `Attributes(LogicalName='${name}')/Microsoft.Dynamics.CRM.LookupAttributeMetadata`, ['Targets'], 0,
  ),
};

let connection: Awaited<ReturnType<Host['getConnection']>>;
let activeRun: AbortController | undefined;
let refreshSequence = 0;
let lookupRun: AbortController | undefined;
let availableOptions: LookupOption[] = [];
const chosenOptions = new Map<string, LookupOption>();
let loadedConfig: GenerationConfig | undefined;
let pendingScope: { scope: ToolScope; source: string } | undefined;
let configBusy = false;
const checkedFiles = new Set<string>();
let saving = false;
let previewRun: {
  connectionId: string;
  environment: string;
  snapshot: ReturnType<typeof normalizeMetadata>;
  files: ReturnType<typeof planDeclarations>['files'];
  log: string[];
} | undefined;

type CompareSource = { name: string; snapshot: Snapshot };
let baseline: CompareSource | undefined;
let target: CompareSource | undefined;
let baselinePick = 0;
let targetPick = 0;

function compareMessage(text: string, error = false) {
  compareStatus.textContent = text;
  compareStatus.dataset.error = String(error);
}

function fileLabel(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function chosenTarget(): CompareSource | undefined {
  if (compareUsePreview.checked) {
    return previewRun ? { name: 'current preview', snapshot: previewRun.snapshot } : undefined;
  }
  return target;
}

function updateCompareControls() {
  compareBaselinePick.disabled = false;
  compareUsePreview.disabled = !previewRun;
  compareTargetPick.disabled = compareUsePreview.checked;
  compareRun.disabled = !(baseline && chosenTarget());
}

function clearComparison() {
  compareOutput.hidden = true;
  compareRows.replaceChildren();
  compareDiagnostics.replaceChildren();
  compareDiagnostics.hidden = true;
  compareSummary.textContent = '';
}

function resetPreviewComparison() {
  if (!compareUsePreview.checked) return;
  compareUsePreview.checked = false;
  target = undefined;
  compareTargetFile.textContent = 'No file chosen.';
  clearComparison();
}

function message(text: string, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

let activeTab: 'files' | 'compare' = 'files';

function selectTab(tab: 'files' | 'compare') {
  activeTab = tab;
  const files = tab === 'files';
  tabFiles.setAttribute('aria-selected', String(files));
  tabCompare.setAttribute('aria-selected', String(!files));
  tabFiles.tabIndex = files ? 0 : -1;
  tabCompare.tabIndex = files ? -1 : 0;
  panelFiles.hidden = !files;
  panelCompare.hidden = files;
}

function updatePreviewVisibility() {
  preview.hidden = !previewRun;
  previewEmpty.hidden = !!previewRun;
}

function updateControls() {
  const hasScope = scopeKind() === 'all' || chosenOptions.size > 0;
  generate.disabled = !connection || !!activeRun || !hasScope;
  copyCli.disabled = generate.disabled;
  loadConfigButton.disabled = configBusy;
  saveConfigButton.disabled = configBusy || !hasScope;
  cancel.hidden = !activeRun;
}

function invalidate() {
  activeRun?.abort();
  activeRun = undefined;
  previewRun = undefined;
  checkedFiles.clear();
  if (dialog.open) dialog.close();
  updatePreviewVisibility();
  resetPreviewComparison();
  updateCompareControls();
  updateControls();
}

async function refreshConnection() {
  const refresh = ++refreshSequence;
  try {
    const selected = await host.getConnection();
    if (refresh !== refreshSequence) return;
    connection = selected;
    connectionLabel.textContent = selected
      ? `${selected.name} · ${selected.environment} · ${environmentOrigin(selected.url)}`
      : 'Assign a Dataverse connection in Power Platform ToolBox.';
  } catch {
    if (refresh !== refreshSequence) return;
    connection = null;
    connectionLabel.textContent = 'The assigned Dataverse connection is unavailable.';
  }
  updateControls();
  if (connection) void refreshLookup();
}

async function syncTheme() {
  try {
    document.documentElement.dataset.theme = await toolbox.utils.getCurrentTheme();
  } catch {
    document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
}

function showOutput(title: string, content: string, options: { detail?: string; highlight?: boolean } = {}) {
  element('output-title').textContent = title;
  const details = element('output-detail');
  details.textContent = options.detail ?? '';
  details.hidden = !options.detail;
  const output = element('output-content');
  if (options.highlight) highlightDeclaration(output, content);
  else output.textContent = content;
  dialog.showModal();
}

function updateSelection() {
  const total = previewRun?.files.length ?? 0;
  const count = checkedFiles.size;
  selectAll.checked = total > 0 && count === total;
  selectAll.indeterminate = count > 0 && count < total;
  element('selection-count').textContent = `${count} of ${total} selected`;
  saveButton.disabled = saving || count === 0;
  snapshotButton.disabled = archiveButton.disabled = selectAll.disabled = saving;
  rows.querySelectorAll<HTMLInputElement>('input').forEach(checkbox => { checkbox.disabled = saving; });
}

function renderDeclarations(files: NonNullable<typeof previewRun>['files']) {
  rows.replaceChildren(...files.map(file => {
    const { name, table, type } = outputLabels(file.path);
    const row = document.createElement('tr');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = file.path;
    checkbox.setAttribute('aria-label', `Select ${file.path}`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) checkedFiles.add(file.path);
      else checkedFiles.delete(file.path);
      updateSelection();
    });
    row.insertCell().append(checkbox);
    row.insertCell().textContent = name;
    row.insertCell().textContent = table;
    row.insertCell().textContent = type;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Preview';
    button.setAttribute('aria-label', `Preview ${file.path}`);
    button.addEventListener('click', () => showOutput(name, file.content, {
      detail: `${file.path} · ${file.symbol}`, highlight: true,
    }));
    row.insertCell().append(button);
    return row;
  }));
  updateSelection();
}

function scopeChanged() {
  const hasOutput = activeRun || previewRun;
  invalidate();
  if (hasOutput) message('Generate a preview for the updated scope.');
}

const scopeKind = (): 'solution' | 'entities' | 'all' =>
  scopeType.value === 'solution' ? 'solution' : scopeType.value === 'all' ? 'all' : 'entities';
const lookupKind = (): LookupKind => scopeKind() === 'solution' ? 'solution' : 'entities';

function readFormFilter(): FormFilter {
  return normalizeFormFilter({
    types: FORM_TYPE_CHOICES.filter(choice => choice.input.checked).map(choice => choice.value),
    states: FORM_STATE_CHOICES.filter(choice => choice.input.checked).map(choice => choice.value),
    names: formNames.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
  }) ?? {};
}

const currentScope = (): { selection: Selection; formFilter: FormFilter } => ({
  selection: parseSelection(scopeKind(), [...chosenOptions.keys()].join(',')),
  formFilter: readFormFilter(),
});

function applyFormFilter(filter: FormFilter): void {
  for (const choice of FORM_TYPE_CHOICES) choice.input.checked = filter.types?.includes(choice.value) ?? false;
  for (const choice of FORM_STATE_CHOICES) choice.input.checked = filter.states?.includes(choice.value) ?? false;
  formNames.value = (filter.names ?? []).join('\n');
}

function updateScopeMode(): void {
  const kind = scopeKind();
  const all = kind === 'all';
  element('scope-label').textContent = all ? 'All supported forms'
    : kind === 'solution' ? 'Find a solution' : 'Find tables';
  if (all) {
    resetLookup();
    lookupHint.textContent = 'Generate to read every supported form in the environment.';
  }
}

function renderSelected() {
  selectedItems.replaceChildren(...[...chosenOptions.values()].map(option => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = `${option.label} ×`;
    remove.setAttribute('aria-label', `Remove ${option.label} (${option.name})`);
    remove.addEventListener('click', () => {
      chosenOptions.delete(option.name);
      renderSelected();
      renderOptions();
      search.focus();
      scopeChanged();
    });
    item.append(remove);
    return item;
  }));
  selectedItems.hidden = chosenOptions.size === 0;
}

function renderOptions() {
  const solution = scopeKind() === 'solution';
  const query = search.value.trim().toLocaleLowerCase();
  const matches = availableOptions.filter(({ name, label }) => `${label} ${name}`.toLocaleLowerCase().includes(query));
  const resultLimit = 50;
  lookupOptions.replaceChildren(...matches.slice(0, resultLimit).map(option => {
    const row = document.createElement('label');
    const input = document.createElement('input');
    input.type = solution ? 'radio' : 'checkbox';
    input.name = 'scope-option';
    input.checked = chosenOptions.has(option.name);
    input.addEventListener('change', () => {
      if (solution) chosenOptions.clear();
      if (input.checked) chosenOptions.set(option.name, option);
      else chosenOptions.delete(option.name);
      renderSelected();
      scopeChanged();
    });
    const text = document.createElement('span');
    text.textContent = option.label === option.name ? option.name : `${option.label} (${option.name})`;
    row.append(input, text);
    return row;
  }));
  lookupOptions.hidden = matches.length === 0;
  lookupHint.textContent = matches.length > resultLimit
    ? `Showing ${resultLimit} of ${matches.length} matches. Refine your search.`
    : matches.length ? (solution ? 'Select one solution.' : 'Select one or more tables.')
      : (query ? 'No items match your search.' : 'No items were found.');
}

function resetLookup() {
  lookupRun?.abort();
  availableOptions = [];
  chosenOptions.clear();
  search.value = '';
  search.disabled = true;
  lookupOptions.hidden = true;
  lookupOptions.replaceChildren();
  lookupHint.textContent = '';
  renderSelected();
}

function applyLoadedScope(scope: ToolScope, source: string) {
  const missing: string[] = [];
  chosenOptions.clear();
  for (const name of scope.names) {
    const match = availableOptions.find(option => option.name.toLowerCase() === name.toLowerCase());
    const option = match ?? { name, label: name };
    chosenOptions.set(option.name, option);
    if (!match) missing.push(name);
  }
  renderOptions();
  renderSelected();
  updateControls();
  message(missing.length
    ? `Loaded ${source}. Not found in the lookup; kept by name: ${missing.join(', ')}.`
    : `Loaded ${source}.`);
}

async function refreshLookup() {
  resetLookup();
  updateControls();
  if (!connection) return;
  if (scopeKind() === 'all') {
    lookupHint.textContent = 'Generate to read every supported form in the environment.';
    return;
  }
  const selected = connection;
  const run = new AbortController();
  lookupRun = run;
  const kind = lookupKind();
  lookupHint.textContent = kind === 'solution' ? 'Loading solutions…' : 'Loading tables…';
  try {
    const options = await loadLookupOptions(kind, {
      query: xml => dataverse.fetchXmlQuery(xml, 0),
      tables: () => dataverse.getAllEntitiesMetadata(['LogicalName', 'DisplayName'], 0),
    }, run.signal);
    if (run.signal.aborted || connection !== selected) return;
    availableOptions = options;
    search.disabled = false;
    const pending = pendingScope;
    if (pending) {
      pendingScope = undefined;
      applyLoadedScope(pending.scope, pending.source);
    } else {
      renderOptions();
    }
    updateControls();
  } catch {
    if (run.signal.aborted || connection !== selected) return;
    lookupHint.textContent = 'Could not load items from Dataverse. ';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry lookup';
    retry.addEventListener('click', () => { void refreshLookup(); });
    lookupHint.append(retry);
  }
}

scopeType.addEventListener('change', () => {
  pendingScope = undefined;
  updateScopeMode();
  if (scopeKind() !== 'all') void refreshLookup();
  scopeChanged();
});
for (const choice of [...FORM_TYPE_CHOICES, ...FORM_STATE_CHOICES]) choice.input.addEventListener('change', scopeChanged);
formNames.addEventListener('input', scopeChanged);
search.addEventListener('input', renderOptions);
search.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
copyCli.addEventListener('click', async () => {
  const selected = connection;
  if (!selected || copyCli.disabled) return;
  try {
    const current = await host.getConnection();
    if (connection !== selected || current?.id !== selected.id || environmentOrigin(current.url) !== environmentOrigin(selected.url)) {
      throw new Error('The connection changed. Select the scope again before copying.');
    }
    if (copyCli.disabled) return;
    const scope = currentScope();
    const command = buildCliCommand(current.url, scope.selection, scope.formFilter);
    await toolbox.utils.copyToClipboard(includeWebApi.checked ? `${command} --web-api` : command);
    message('CLI command copied. Sign in with az login if needed.');
  } catch (error) {
    message(error instanceof Error ? error.message : 'Could not copy the CLI command.', true);
  }
});
async function loadConfiguration() {
  if (!toolbox?.fileSystem) {
    message('Open this tool inside Power Platform ToolBox to load a configuration file.', true);
    return;
  }
  if (configBusy) return;
  configBusy = true;
  updateControls();
  try {
    const path = await toolbox.fileSystem.selectPath({
      type: 'file',
      title: 'Load configuration',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (path === null) {
      message('Load cancelled.');
      return;
    }
    const text = await toolbox.fileSystem.readText(path);
    const source = fileLabel(path);
    const config = loadConfigText(text, source);
    loadedConfig = config;
    const scope = readScope(config);
    includeWebApi.checked = scope.webApi;
    scopeType.value = scope.kind;
    applyFormFilter(scope.formFilter);
    invalidate();
    if (scope.kind === 'all') {
      pendingScope = undefined;
      updateScopeMode();
      message(`Loaded ${source}. All supported forms will be read on generate.`);
    } else {
      element('scope-label').textContent = scope.kind === 'solution' ? 'Find a solution' : 'Find tables';
      pendingScope = { scope, source };
      await refreshLookup();
      if (pendingScope?.scope === scope) {
        message(`Loaded ${source}. The saved selection will be applied when the lookup loads.`);
      }
    }
  } catch (error) {
    message(error instanceof ConfigError ? error.message
      : error instanceof Error ? error.message : 'Could not load the configuration.', true);
  } finally {
    configBusy = false;
    updateControls();
  }
}

async function saveConfiguration() {
  if (!toolbox?.fileSystem) {
    message('Open this tool inside Power Platform ToolBox to save a configuration file.', true);
    return;
  }
  if (configBusy || (scopeKind() !== 'all' && chosenOptions.size === 0)) return;
  configBusy = true;
  updateControls();
  try {
    const scope: ToolScope = {
      kind: scopeKind(),
      names: [...chosenOptions.keys()],
      webApi: includeWebApi.checked,
      formFilter: readFormFilter(),
    };
    const text = saveConfigText(withScope(loadedConfig, scope));
    const path = await toolbox.fileSystem.saveFile(
      'xrmtypesgen.config.json',
      text,
      [{ name: 'JSON', extensions: ['json'] }],
    );
    message(path ? `Saved configuration to ${path}.` : 'Save cancelled.');
  } catch (error) {
    message(error instanceof ConfigError ? error.message
      : error instanceof Error ? error.message : 'Could not save the configuration.', true);
  } finally {
    configBusy = false;
    updateControls();
  }
}

loadConfigButton.addEventListener('click', () => { void loadConfiguration(); });
saveConfigButton.addEventListener('click', () => { void saveConfiguration(); });
selectAll.addEventListener('change', () => {
  checkedFiles.clear();
  rows.querySelectorAll<HTMLInputElement>('input').forEach(checkbox => {
    checkbox.checked = selectAll.checked;
    if (checkbox.checked) checkedFiles.add(checkbox.value);
  });
  updateSelection();
});
logButton.addEventListener('click', () => {
  if (previewRun) showOutput('Generation log', previewRun.log.join('\n'));
});
element('close-output').addEventListener('click', () => dialog.close());
cancel.addEventListener('click', () => {
  invalidate();
  message('Generation cancelled.');
});

scopeForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!connection || activeRun || (scopeKind() !== 'all' && chosenOptions.size === 0)) return;
  const selected = connection;
  const webApi = includeWebApi.checked;
  const run = new AbortController();
  invalidate();
  selectTab('files');
  activeRun = run;
  updateControls();
  const log = ['Reading form metadata…'];
  message(log[0]);
  try {
    const { selection, formFilter } = currentScope();
    const result = await collectMetadata(host, selected, selection, run.signal, text => {
      if (activeRun === run) {
        log.push(text);
        message(text);
      }
    }, webApi, formFilter);
    if (activeRun !== run) return;
    const snapshot = normalizeMetadata(result.source, result.forms, result.attributes, result.quickViews, result.stages);
    const plan = planDeclarations(snapshot, { webApi });
    const warnings = [...result.diagnostics, ...plan.diagnostics];
    const summary = `Generated ${plan.files.length} ${plan.files.length === 1 ? 'file' : 'files'}.`;
    log.push(...warnings.map(warning => `Warning: ${warning}`), summary);
    previewRun = { connectionId: selected.id, environment: result.source.environment, snapshot, files: plan.files, log };
    renderDeclarations(plan.files);
    updatePreviewVisibility();
    selectTab('files');
    updateCompareControls();
    message(warnings.length ? `${summary} View log for ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}.` : summary);
  } catch (error) {
    if (activeRun === run) message(error instanceof Error ? error.message : 'Generation failed.', true);
  } finally {
    if (activeRun === run) activeRun = undefined;
    updateControls();
  }
});

async function save(kind: 'snapshot' | 'folder' | 'archive') {
  const result = previewRun;
  if (!result || saving || (kind === 'folder' && checkedFiles.size === 0)) return;
  const selectedFiles = result.files.filter(file => checkedFiles.has(file.path));
  saving = true;
  updateSelection();
  const assertCurrent = () => {
    if (result !== previewRun) throw new Error('The preview changed. Select files from the current preview.');
  };
  const matchesConnection = async () => {
    const current = await host.getConnection();
    return current?.id === result.connectionId && environmentOrigin(current.url) === result.environment;
  };
  try {
    const matched = await matchesConnection();
    if (result !== previewRun) return;
    if (!matched) {
      invalidate();
      message('The connection changed. Generate a new preview before exporting.', true);
      await refreshConnection();
      return;
    }
    let path: string | null;
    if (kind === 'snapshot') {
      path = await toolbox.fileSystem.saveFile('forms.snapshot.json', serializeSnapshot(result.snapshot), [{ name: 'Snapshot JSON', extensions: ['json'] }]);
    } else if (kind === 'archive') {
      path = await toolbox.fileSystem.saveFile('xrm-forms.zip', declarationArchive(result.files), [{ name: 'ZIP archive', extensions: ['zip'] }]);
    } else {
      path = await toolbox.fileSystem.selectPath({ type: 'folder', title: 'Save selected files' });
      if (path) {
        assertCurrent();
        if (!await matchesConnection()) throw new Error('The connection changed. Generate a new preview before exporting.');
        await saveDeclarationsToFolder(toolbox.fileSystem, path, selectedFiles, assertCurrent);
        message(`Saved ${selectedFiles.length} ${selectedFiles.length === 1 ? 'file' : 'files'} to ${path}.`);
        return;
      }
    }
    if (result === previewRun) message(path ? `Saved ${path}` : 'Save cancelled.');
  } catch (error) {
    if (result === previewRun) message(error instanceof Error ? error.message : 'Export failed.', true);
  } finally {
    saving = false;
    updateSelection();
  }
}

saveButton.addEventListener('click', () => { void save('folder'); });
archiveButton.addEventListener('click', () => { void save('archive'); });
snapshotButton.addEventListener('click', () => { void save('snapshot'); });

async function pickSnapshot(side: 'baseline' | 'target') {
  if (!toolbox?.fileSystem) {
    compareMessage('Open this tool inside Power Platform ToolBox to choose snapshot files.', true);
    return;
  }
  const sequence = side === 'baseline' ? ++baselinePick : ++targetPick;
  const current = () => (side === 'baseline' ? baselinePick : targetPick) === sequence;
  const button = side === 'baseline' ? compareBaselinePick : compareTargetPick;
  const label = side === 'baseline' ? compareBaselineFile : compareTargetFile;
  compareMessage('');
  button.disabled = true;
  try {
    const path = await toolbox.fileSystem.selectPath({
      type: 'file',
      title: side === 'baseline' ? 'Choose a baseline snapshot' : 'Choose a snapshot to compare',
      filters: [{ name: 'Snapshot JSON', extensions: ['json'] }],
    });
    if (path === null) return;
    const text = await toolbox.fileSystem.readText(path);
    if (!current()) return;
    const source: CompareSource = { name: fileLabel(path), snapshot: parseSnapshotText(text, side) };
    if (side === 'baseline') baseline = source;
    else target = source;
    label.textContent = source.name;
    clearComparison();
  } catch (error) {
    if (!current()) return;
    if (side === 'baseline') baseline = undefined;
    else target = undefined;
    label.textContent = 'No file chosen.';
    clearComparison();
    compareMessage(error instanceof Error ? error.message : 'Could not read the snapshot.', true);
  } finally {
    if (current()) updateCompareControls();
  }
}

function renderComparison(report: SnapshotDiffReport, beforeName: string, afterName: string) {
  const view = comparisonView(report);
  compareRows.replaceChildren(...view.changes.map(change => {
    const row = document.createElement('tr');
    row.dataset.impact = change.impact;
    row.insertCell().textContent = change.impact;
    row.insertCell().textContent = change.location;
    row.insertCell().textContent = change.message;
    const values = document.createElement('td');
    values.textContent = change.before === null && change.after === null
      ? '—' : `${change.before ?? '—'} → ${change.after ?? '—'}`;
    row.append(values);
    return row;
  }));
  compareDiagnostics.replaceChildren(...view.diagnostics.map(diagnostic => {
    const item = document.createElement('li');
    item.textContent = diagnostic;
    return item;
  }));
  compareDiagnostics.hidden = view.diagnostics.length === 0;
  const { potentiallyBreaking, additive, informational } = view.summary;
  const total = view.changes.length;
  compareSummary.textContent = total === 0
    ? `No changes between ${beforeName} and ${afterName}.`
    : `${total} ${total === 1 ? 'change' : 'changes'} between ${beforeName} and ${afterName}: ` +
      `${potentiallyBreaking} potentially breaking, ${additive} additive, ${informational} informational.`;
  compareMessage('');
  compareOutput.hidden = false;
}

compareBaselinePick.addEventListener('click', () => { void pickSnapshot('baseline'); });
compareTargetPick.addEventListener('click', () => { void pickSnapshot('target'); });
compareUsePreview.addEventListener('change', () => {
  if (compareUsePreview.checked) {
    target = undefined;
    compareTargetFile.textContent = 'No file chosen.';
  }
  clearComparison();
  compareMessage('');
  updateCompareControls();
});
compareRun.addEventListener('click', () => {
  const before = baseline;
  const after = chosenTarget();
  if (!before || !after) return;
  clearComparison();
  let report: SnapshotDiffReport;
  try {
    report = compareSnapshots(before.snapshot, after.snapshot);
  } catch (error) {
    compareMessage(error instanceof Error ? error.message : 'Comparison failed.', true);
    return;
  }
  renderComparison(report, before.name, after.name);
});

const tabButtons: ReadonlyArray<readonly [HTMLButtonElement, 'files' | 'compare']> = [
  [tabFiles, 'files'], [tabCompare, 'compare'],
];
for (const [button, name] of tabButtons) button.addEventListener('click', () => selectTab(name));
tabList.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const next = activeTab === 'files' ? 'compare' : 'files';
  selectTab(next);
  (next === 'files' ? tabFiles : tabCompare).focus();
});

if (toolbox?.connections && dataverse) {
  toolbox.events.on((_, payload) => {
    if (payload.event.startsWith('connection:')) {
      connection = null;
      resetLookup();
      const hasOutput = activeRun || previewRun;
      invalidate();
      if (hasOutput) message('The connection changed. Generate a new preview.');
      void refreshConnection();
    }
    if (payload.event === 'settings:updated') void syncTheme();
  });
  void refreshConnection();
  void syncTheme();
} else {
  connectionLabel.textContent = 'Open this tool inside Power Platform ToolBox.';
}
