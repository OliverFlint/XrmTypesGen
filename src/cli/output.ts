import { createHash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';
import type { Source, planDeclarations } from '../core';

const manifestName = '.xrmtypesgen.json';
const lockName = '.xrmtypesgen.lock';
const journalName = '.xrmtypesgen-transaction.json';

type PlannedFile = ReturnType<typeof planDeclarations>['files'][number];
type OwnedFile = Omit<PlannedFile, 'content'> & { hash: string };
type Manifest = { version: 1; source: string; files: OwnedFile[] };
type Change = { path: string; before: string | null; content?: string };
type OutputResult = { changed: string[]; stale: string[]; drift: string[] };

function hash(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function safePath(path: string): string {
  const unsafe = /[\u0000-\u001f<>:"\\|?*]/u;
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;
  const parts = path.split('/');
  if (path === 'Xrm/Choices.ts' || path === 'Xrm/WebApi.d.ts' || path === 'Xrm/WebApiQuery.ts') return path;
  if (parts.slice(0, 2).join('/') !== 'Xrm/Forms' || parts.length !== 5 ||
      !path.endsWith('.d.ts') || parts.some(part =>
        !part || part === '.' || part === '..' || /[. ]$/u.test(part) ||
        unsafe.test(part) || reserved.test(part)
      )) {
    throw new Error(`Unsafe declaration path: ${JSON.stringify(path)}.`);
  }
  return path;
}

function pathKey(path: string): string {
  return safePath(path).normalize('NFC').toLowerCase();
}

async function inspect(absolute: string, leaf: 'file' | 'directory'): Promise<boolean> {
  const root = parse(absolute).root;
  const components = relative(root, absolute).split(sep).filter(Boolean);
  let current = root;
  for (const [index, component] of components.entries()) {
    current = join(current, component);
    try {
      const stat = await lstat(current);
      const directory = index < components.length - 1 || leaf === 'directory';
      if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) {
        throw new Error(`Unexpected filesystem entry at ${current}. Use a real ${directory ? 'directory' : 'file'}.`);
      }
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return false;
      throw error;
    }
  }
  return true;
}

async function readOptional(path: string): Promise<Buffer | null> {
  return await inspect(path, 'file') ? readFile(path) : null;
}

function parseManifest(buffer: Buffer): Manifest {
  const value = JSON.parse(buffer.toString('utf8')) as Partial<Manifest> | null;
  if (!value || value.version !== 1 || typeof value.source !== 'string' || !Array.isArray(value.files)) {
    throw new Error('Unsupported or invalid output manifest.');
  }
  const seen = new Set<string>();
  for (const file of value.files) {
    if (!file || typeof file.path !== 'string' || typeof file.formId !== 'string' ||
        typeof file.symbol !== 'string' || typeof file.hash !== 'string' || !/^[a-f0-9]{64}$/u.test(file.hash)) {
      throw new Error('Invalid output manifest file entry.');
    }
    const key = pathKey(file.path);
    if (seen.has(key)) throw new Error(`Duplicate output manifest path: ${file.path}.`);
    seen.add(key);
  }
  return value as Manifest;
}

// Ownership is deliberately keyed by environment and base selection only, excluding source.formFilter,
// so the current manifest key is preserved and unfiltered output is not invalidated. Narrowing a filter
// simply leaves fewer planned files, which surface the dropped declarations as stale; only --prune,
// under the existing ownership and edit checks, actually deletes them.
function sourceKey(source: Source): string {
  const selection = source.selection;
  switch (selection.kind) {
    case 'all': return JSON.stringify([source.environment, 'all']);
    case 'solution': return JSON.stringify([source.environment, 'solution', selection.name.toLowerCase()]);
    case 'entities': return JSON.stringify([source.environment, 'entities', [...selection.names].sort()]);
  }
}

async function compareOutput(
  root: string,
  files: readonly PlannedFile[],
  source: Source,
  prune: boolean,
  check: boolean,
): Promise<OutputResult & { changes: Change[] }> {
  const previousBuffer = await readOptional(join(root, manifestName));
  const previous = previousBuffer && parseManifest(previousBuffer);
  const identity = sourceKey(source);
  if (previous && previous.source !== identity) {
    throw new Error('Output manifest belongs to a different environment or selector. Choose a separate output directory.');
  }
  if (!files.length) throw new Error('No supported forms were selected.');

  const previousByPath = new Map(previous?.files.map(file => [file.path, file]) ?? []);
  const planByPath = new Map<string, PlannedFile>();
  const planSymbols = new Set<string>();
  for (const file of files) {
    const key = pathKey(file.path);
    if (planByPath.has(key) || planSymbols.has(file.symbol)) {
      throw new Error(`Conflicting declaration path or symbol: ${file.path} (${file.symbol}).`);
    }
    planByPath.set(key, file);
    planSymbols.add(file.symbol);
  }

  const stale = [...previousByPath.values()].filter(file => planByPath.get(pathKey(file.path))?.path !== file.path);
  const removals = new Set<string>();
  const changes: Change[] = [];
  const drift: string[] = [];
  for (const file of stale) {
    const key = pathKey(file.path);
    if (!prune && !check && (planByPath.has(key) || planSymbols.has(file.symbol))) {
      throw new Error(`Stale declaration conflicts with the new output: ${file.path}. Review the existing file and rerun with --prune.`);
    }
    const content = await readOptional(join(root, file.path));
    if (!content) continue;
    if (prune) {
      if (hash(content) !== file.hash) throw new Error(`Stale declaration was edited: ${file.path}.`);
      changes.push({ path: file.path, before: file.hash });
      removals.add(key);
    }
  }

  const owned: OwnedFile[] = [];
  for (const file of files) {
    const entry = previousByPath.get(file.path);
    const current = removals.has(pathKey(file.path)) ? null : await readOptional(join(root, file.path));
    const currentHash = current && hash(current);
    const expected = hash(file.content);
    if (current && !entry) {
      if (!check) throw new Error(`File is outside generator ownership: ${file.path}. Choose a fresh output directory.`);
      drift.push(`Unmanaged: ${file.path}`);
    } else if (entry && currentHash && entry.hash !== currentHash) {
      if (!check) throw new Error(`Generated declaration was edited: ${file.path}.`);
      drift.push(`Edited: ${file.path}`);
    } else if (currentHash !== expected) {
      changes.push({ path: file.path, before: currentHash, content: file.content });
      drift.push(`${current ? 'Changed' : 'Missing'}: ${file.path}`);
    }
    owned.push({ path: file.path, symbol: file.symbol, formId: file.formId, hash: expected });
  }

  if (!prune) owned.push(...stale);
  owned.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const manifest: Manifest = { version: 1, source: identity, files: owned };
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  if (previousBuffer?.toString('utf8') !== content) {
    changes.push({ path: manifestName, before: previousBuffer && hash(previousBuffer), content });
    drift.push(`${previousBuffer ? 'Changed' : 'Missing'}: ${manifestName}`);
  }
  return {
    changes,
    changed: changes.filter(change => change.path !== manifestName).map(change => change.path),
    stale: prune ? [] : stale.map(file => file.path),
    drift: [...drift, ...stale.map(file => `Stale: ${file.path}`)],
  };
}

async function removeIfPresent(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }
}

async function createParents(root: string, parent: string, created: string[]): Promise<void> {
  let directory = root;
  for (const component of relative(root, parent).split(sep).filter(Boolean)) {
    directory = join(directory, component);
    if (await inspect(directory, 'directory')) continue;
    await mkdir(directory);
    created.push(directory);
  }
}

async function commit(root: string, changes: Change[]): Promise<void> {
  if (!changes.length) return;
  const folder = await mkdtemp(join(root, '.xrmtypesgen-stage-'));
  const journal = join(root, journalName);
  const staged = changes.map((change, index) => ({
    ...change,
    target: join(root, change.path),
    next: join(folder, `${index}.next`),
    backup: join(folder, `${index}.backup`),
  }));
  const applied: typeof staged = [];
  const directories: string[] = [];
  let keepRecovery = false;
  let journalWritten = false;
  try {
    for (const item of staged) {
      if (item.content !== undefined) await writeFile(item.next, item.content, { flag: 'wx' });
      if (item.before !== null) {
        const previous = await readOptional(item.target);
        if (!previous || hash(previous) !== item.before) {
          throw new Error(`Destination changed during generation: ${item.path}.`);
        }
        await writeFile(item.backup, previous, { flag: 'wx' });
      }
    }
    await writeFile(journal, JSON.stringify({
      stage: folder,
      changes: staged.map(item => ({
        path: item.path,
        before: item.before,
        after: item.content === undefined ? null : hash(item.content),
        backup: item.before === null ? null : item.backup,
      })),
    }, null, 2), { flag: 'wx' });
    journalWritten = true;
    for (const item of staged) {
      const current = await readOptional(item.target);
      if ((current && hash(current)) !== item.before) {
        throw new Error(`Destination changed during generation: ${item.path}.`);
      }
      if (item.content !== undefined) {
        await createParents(root, dirname(item.target), directories);
        if (current) await rename(item.next, item.target);
        else await link(item.next, item.target);
      } else {
        await unlink(item.target);
      }
      applied.push(item);
    }
  } catch (error) {
    try {
      for (const item of applied.reverse()) {
        const current = await readOptional(item.target);
        const expected = item.content === undefined ? null : hash(item.content);
        if ((current && hash(current)) !== expected) {
          throw new Error(`Destination changed during rollback: ${item.path}.`);
        }
        if (item.before !== null) await rename(item.backup, item.target);
        else await unlink(item.target);
      }
      for (const directory of directories.reverse()) await rmdir(directory);
    } catch (rollbackError) {
      keepRecovery = true;
      throw new AggregateError([error, rollbackError], `Write and rollback failed. Keep ${journal} and restore the staged backups before retrying.`);
    }
    throw error;
  } finally {
    if (!keepRecovery) {
      if (journalWritten) await unlink(journal);
      for (const item of staged) {
        await removeIfPresent(item.next);
        await removeIfPresent(item.backup);
      }
      await rmdir(folder);
    }
  }
}

async function checkInterrupted(root: string): Promise<void> {
  if (await inspect(join(root, journalName), 'file')) {
    throw new Error(`An output transaction was interrupted. Inspect ${join(root, journalName)} and restore its backups before removing the journal and lock.`);
  }
}

export async function applyOutput(
  directory: string,
  files: readonly PlannedFile[],
  source: Source,
  options: { check: boolean; prune: boolean },
): Promise<OutputResult> {
  const root = resolve(directory);
  await inspect(root, 'directory');
  await checkInterrupted(root);
  const lockPath = join(root, lockName);
  if (options.check) {
    if (await inspect(lockPath, 'file')) throw new Error(`Output directory is locked: ${root}.`);
    return compareOutput(root, files, source, false, true);
  }
  await mkdir(root, { recursive: true });
  try {
    await writeFile(lockPath, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if (hasCode(error, 'EEXIST')) {
      throw new Error(`Output directory is locked: ${root}. If no generator is running, inspect and remove ${lockPath}.`);
    }
    throw error;
  }
  try {
    await checkInterrupted(root);
    const result = await compareOutput(root, files, source, options.prune, false);
    await commit(root, result.changes);
    return result;
  } finally {
    await unlink(lockPath);
  }
}
