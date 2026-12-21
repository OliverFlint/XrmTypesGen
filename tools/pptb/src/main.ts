/// <reference types="@pptb/types" />

import { normalizeMetadata, planDeclarations, serializeSnapshot } from '../../../src/core';
import { declarationArchive } from './archive';
import { highlightDeclaration } from './declaration-highlight';
import { saveDeclarationsToFolder } from './folder-export';
import { outputLabels } from './output-labels';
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

const toolbox = window.toolboxAPI;
const dataverse = window.dataverseAPI;

const host: Host = {
  getConnection: () => toolbox.connections.getConnection(0),
  tableMetadata: table => dataverse.getEntityMetadata(table, true, ['ObjectTypeCode'], 0),
  tableMetadataById: id => dataverse.getEntityMetadata(id, false, ['LogicalName'], 0),
  query: fetchXml => dataverse.fetchXmlQuery(fetchXml, 0, {
    Prefer: 'odata.include-annotations="Microsoft.Dynamics.CRM.fetchxmlpagingcookie,Microsoft.Dynamics.CRM.morerecords"',
  }),
  relationships: (table, path, columns) => dataverse.getEntityRelatedMetadata(table, path, columns, 0),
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
const checkedFiles = new Set<string>();
let saving = false;
let previewRun: {
  connectionId: string;
  environment: string;
  snapshot: ReturnType<typeof normalizeMetadata>;
  files: ReturnType<typeof planDeclarations>['files'];
  log: string[];
} | undefined;

function message(text: string, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function updateControls() {
  generate.disabled = !connection || !!activeRun || chosenOptions.size === 0;
  copyCli.disabled = generate.disabled;
  cancel.hidden = !activeRun;
}

function invalidate() {
  activeRun?.abort();
  activeRun = undefined;
  previewRun = undefined;
  checkedFiles.clear();
  if (dialog.open) dialog.close();
  preview.hidden = true;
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

const scopeKind = (): LookupKind => scopeType.value === 'solution' ? 'solution' : 'entities';
const currentScope = () => parseSelection(scopeKind(), [...chosenOptions.keys()].join(','));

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

async function refreshLookup() {
  resetLookup();
  updateControls();
  if (!connection) return;
  const selected = connection;
  const run = new AbortController();
  lookupRun = run;
  const kind = scopeKind();
  lookupHint.textContent = kind === 'solution' ? 'Loading solutions…' : 'Loading tables…';
  try {
    const options = await loadLookupOptions(kind, {
      query: xml => dataverse.fetchXmlQuery(xml, 0),
      tables: () => dataverse.getAllEntitiesMetadata(['LogicalName', 'DisplayName'], 0),
    }, run.signal);
    if (run.signal.aborted || connection !== selected) return;
    availableOptions = options;
    search.disabled = false;
    renderOptions();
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
  element('scope-label').textContent = scopeKind() === 'solution' ? 'Find a solution' : 'Find tables';
  void refreshLookup();
  scopeChanged();
});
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
    const command = buildCliCommand(current.url, currentScope());
    await toolbox.utils.copyToClipboard(includeWebApi.checked ? `${command} --web-api` : command);
    message('CLI command copied. Sign in with az login if needed.');
  } catch (error) {
    message(error instanceof Error ? error.message : 'Could not copy the CLI command.', true);
  }
});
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
  if (!connection || activeRun || chosenOptions.size === 0) return;
  const selected = connection;
  const webApi = includeWebApi.checked;
  const run = new AbortController();
  invalidate();
  activeRun = run;
  updateControls();
  const log = ['Reading form metadata…'];
  message(log[0]);
  try {
    const selection = currentScope();
    const result = await collectMetadata(host, selected, selection, run.signal, text => {
      if (activeRun === run) {
        log.push(text);
        message(text);
      }
    }, webApi);
    if (activeRun !== run) return;
    const snapshot = normalizeMetadata(result.source, result.forms, result.attributes, result.quickViews, result.stages, result.relationships);
    const plan = planDeclarations(snapshot, { webApi });
    const warnings = [...result.diagnostics, ...plan.diagnostics];
    const summary = `Generated ${plan.files.length} ${plan.files.length === 1 ? 'file' : 'files'}.`;
    log.push(...warnings.map(warning => `Warning: ${warning}`), summary);
    previewRun = { connectionId: selected.id, environment: result.source.environment, snapshot, files: plan.files, log };
    renderDeclarations(plan.files);
    preview.hidden = false;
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
