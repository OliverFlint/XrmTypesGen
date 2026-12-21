import type { DeclarationFile } from '../../../src/core';

type FileSystem = {
  exists(path: string): Promise<boolean>;
  createDirectory(path: string): Promise<void>;
  writeText(path: string, content: string): Promise<void>;
};

export async function saveDeclarationsToFolder(
  fs: FileSystem, folder: string, files: readonly DeclarationFile[], assertCurrent: () => void,
): Promise<void> {
  const separator = /^(?:[a-z]:|\\\\)/i.test(folder) ? '\\' : '/';
  const root = folder.replace(/[\\/]+$/, '');
  const paths = new Set<string>();
  const targets = files.map(file => {
    const parts = file.path.split('/');
    const key = file.path.normalize('NFC').toLowerCase();
    const shared = file.path === 'Xrm/Choices.ts' || file.path === 'Xrm/WebApi.d.ts' || file.path === 'Xrm/WebApiQuery.ts';
    const form = parts.length === 5 && parts[0] === 'Xrm' && parts[1] === 'Forms' && file.path.endsWith('.d.ts');
    if ((!shared && !form) ||
        parts.some(part => !part || /[. ]$|[\\:<>"|?*\x00-\x1f]/.test(part)) || paths.has(key)) {
      throw new Error(`Invalid or duplicate declaration path: ${file.path}`);
    }
    paths.add(key);
    const directory = `${root}${separator}${parts.slice(0, -1).join(separator)}`;
    return { directory, path: `${directory}${separator}${parts.at(-1)}`, file };
  });
  for (const target of targets) {
    assertCurrent();
    if (await fs.exists(target.path)) throw new Error(`A declaration already exists at ${target.path}. Choose another folder.`);
  }
  let saved = 0;
  try {
    const directories = new Set<string>();
    for (const target of targets) {
      assertCurrent();
      if (!directories.has(target.directory)) {
        await fs.createDirectory(target.directory);
        directories.add(target.directory);
      }
      if (await fs.exists(target.path)) throw new Error(`A declaration already exists at ${target.path}.`);
      assertCurrent();
      await fs.writeText(target.path, target.file.content);
      saved++;
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unknown file system error.';
    throw new Error(`Saved ${saved} of ${targets.length} declarations. ${detail}`);
  }
}
