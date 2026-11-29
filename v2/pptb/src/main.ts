/// <reference types="@pptb/types" />

import { normalizeMetadata, planDeclarations, serializeSnapshot } from '../../core';
import { declarationArchive } from './archive';
import { collectMetadata, environmentOrigin, parseSelection } from './host';
import type { Host } from './host';

function element<T extends HTMLElement>(id: string): T {
  const match = document.getElementById(id);
  if (!match) throw new Error(`Missing tool element ${id}.`);
  return match as T;
}

const connectionLabel = element('connection');
const scopeForm = element<HTMLFormElement>('scope-form');
const scopeType = element<HTMLSelectElement>('scope-type');
const scopeValue = element<HTMLInputElement>('scope-value');
const generate = element<HTMLButtonElement>('generate');
const cancel = element<HTMLButtonElement>('cancel');
const status = element('status');
const preview = element('preview');
const files = element<HTMLSelectElement>('file');
const snapshotButton = element<HTMLButtonElement>('save-snapshot');
const declarationButton = element<HTMLButtonElement>('save-file');
const archiveButton = element<HTMLButtonElement>('save-archive');

const toolbox = window.toolboxAPI;
const dataverse = window.dataverseAPI;

const host: Host = {
  getConnection: () => toolbox.connections.getConnection(0),
  tableMetadata: table => dataverse.getEntityMetadata(table, true, ['ObjectTypeCode'], 0),
  query: fetchXml => dataverse.fetchXmlQuery(fetchXml, 0, {
    Prefer: 'odata.include-annotations="Microsoft.Dynamics.CRM.fetchxmlpagingcookie,Microsoft.Dynamics.CRM.morerecords"',
  }),
  attributes: table => dataverse.getEntityRelatedMetadata(table, 'Attributes', ['LogicalName', 'AttributeType'], 0),
};

let connection: Awaited<ReturnType<Host['getConnection']>>;
let activeRun: AbortController | undefined;
let refreshSequence = 0;
let previewRun: {
  connectionId: string;
  environment: string;
  snapshot: ReturnType<typeof normalizeMetadata>;
  files: ReturnType<typeof planDeclarations>['files'];
} | undefined;

function message(text: string, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function updateControls() {
  generate.disabled = !connection || !!activeRun;
  cancel.hidden = !activeRun;
}

function invalidate() {
  activeRun?.abort();
  activeRun = undefined;
  previewRun = undefined;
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
}

async function syncTheme() {
  try {
    document.documentElement.dataset.theme = await toolbox.utils.getCurrentTheme();
  } catch {
    document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
}

function showFile() {
  const file = previewRun?.files[files.selectedIndex];
  element('symbol').textContent = file?.symbol ?? '';
  element('code').textContent = file?.content ?? '';
}

function scopeChanged() {
  const hasOutput = activeRun || previewRun;
  invalidate();
  if (hasOutput) message('Generate a preview for the updated scope.');
}

scopeType.addEventListener('change', () => {
  const solution = scopeType.value === 'solution';
  element('scope-label').textContent = solution ? 'Solution unique name' : 'Table logical names';
  element('scope-hint').textContent = solution
    ? 'Use the unique name shown in Dataverse.'
    : 'Separate logical names with commas, for example account, contact.';
  scopeValue.value = '';
  scopeChanged();
});
scopeValue.addEventListener('input', scopeChanged);
files.addEventListener('change', showFile);
cancel.addEventListener('click', () => {
  invalidate();
  message('Generation cancelled.');
});

scopeForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!connection || activeRun) return;
  const selected = connection;
  const run = new AbortController();
  invalidate();
  activeRun = run;
  updateControls();
  message('Reading form metadata…');
  try {
    const kind = scopeType.value === 'solution' ? 'solution' : 'entities';
    const selection = parseSelection(kind, scopeValue.value);
    const result = await collectMetadata(host, selected, selection, run.signal, text => {
      if (activeRun === run) message(text);
    });
    if (activeRun !== run) return;
    const snapshot = normalizeMetadata(result.source, result.forms, result.attributes);
    const plan = planDeclarations(snapshot);
    previewRun = { connectionId: selected.id, environment: result.source.environment, snapshot, files: plan.files };
    files.replaceChildren(...plan.files.map(file => new Option(file.path)));
    const warnings = [...result.diagnostics, ...plan.diagnostics];
    const diagnostics = element('diagnostics');
    diagnostics.replaceChildren(...warnings.map(warning => {
      const listItem = document.createElement('li');
      listItem.textContent = warning;
      return listItem;
    }));
    diagnostics.hidden = warnings.length === 0;
    preview.hidden = false;
    showFile();
    message(`Generated ${plan.files.length} declaration ${plan.files.length === 1 ? 'file' : 'files'}.`);
  } catch (error) {
    if (activeRun === run) message(error instanceof Error ? error.message : 'Generation failed.', true);
  } finally {
    if (activeRun === run) activeRun = undefined;
    updateControls();
  }
});

async function save(kind: 'snapshot' | 'declaration' | 'archive') {
  const result = previewRun;
  if (!result || declarationButton.disabled) return;
  declarationButton.disabled = snapshotButton.disabled = archiveButton.disabled = true;
  try {
    const selected = await host.getConnection();
    if (result !== previewRun) return;
    if (selected?.id !== result.connectionId || environmentOrigin(selected.url) !== result.environment) {
      invalidate();
      message('The connection changed. Generate a new preview before exporting.', true);
      await refreshConnection();
      return;
    }
    const file = result.files[files.selectedIndex];
    if (kind === 'declaration' && !file) return;
    let path: string | null;
    if (kind === 'snapshot') {
      path = await toolbox.fileSystem.saveFile('forms.snapshot.json', serializeSnapshot(result.snapshot), [{ name: 'Snapshot JSON', extensions: ['json'] }]);
    } else if (kind === 'archive') {
      path = await toolbox.fileSystem.saveFile('xrm-forms.zip', declarationArchive(result.files), [{ name: 'ZIP archive', extensions: ['zip'] }]);
    } else {
      path = await toolbox.fileSystem.saveFile(file.path.split('/').pop()!, file.content, [{ name: 'TypeScript declaration', extensions: ['ts'] }]);
    }
    if (result === previewRun) message(path ? `Saved ${path}` : 'Save cancelled.');
  } catch (error) {
    if (result === previewRun) message(error instanceof Error ? error.message : 'Export failed.', true);
  } finally {
    declarationButton.disabled = snapshotButton.disabled = archiveButton.disabled = false;
  }
}

declarationButton.addEventListener('click', () => { void save('declaration'); });
archiveButton.addEventListener('click', () => { void save('archive'); });
snapshotButton.addEventListener('click', () => { void save('snapshot'); });

if (toolbox?.connections && dataverse) {
  toolbox.events.on((_, payload) => {
    if (payload.event.startsWith('connection:')) {
      connection = null;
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
