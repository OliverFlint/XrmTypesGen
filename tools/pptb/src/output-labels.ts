export function outputLabels(path: string): { name: string; table: string; type: string } {
  const parts = path.split('/');
  const name = parts.at(-1)!;
  if (path === 'Xrm/Choices.ts') return { name, table: '—', type: 'Choice constants' };
  if (path === 'Xrm/WebApi.d.ts' || path === 'Xrm/WebApiQuery.ts') return { name, table: '—', type: 'Web API' };
  if (parts[0] === 'Xrm' && parts[1] === 'Forms' && parts.length === 5) {
    const [, , table, kind] = parts;
    if (kind === 'main') return { name, table, type: 'Main' };
    if (kind === 'quickcreate') return { name, table, type: 'Quick create' };
  }
  return { name, table: '—', type: 'TypeScript' };
}
