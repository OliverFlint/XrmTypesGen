import { strToU8, zipSync } from 'fflate';

export function declarationArchive(files: readonly { path: string; content: string }[]): Uint8Array {
  const entries: Record<string, Uint8Array> = Object.create(null);
  for (const file of files) entries[file.path] = strToU8(file.content);
  return zipSync(entries, { mtime: new Date(1980, 0, 1), level: 3 });
}
