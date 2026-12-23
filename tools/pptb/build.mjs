import { cp, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

if (process.argv.includes('--test')) {
  const directory = await mkdtemp(join(tmpdir(), 'xrmtypesgen-pptb-'));
  try {
    const entryPoints = (await readdir('test'))
      .filter(name => name.endsWith('.test.ts'))
      .sort()
      .map(name => join('test', name));
    await build({ entryPoints, outbase: 'test', outdir: directory, outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node' });
    // The test runner treats a bare directory as a file, so discover the built
    // tests with a glob over the output directory instead.
    const result = spawnSync(process.execPath, ['--test', join(directory, '**', '*.test.cjs')], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
} else {
  await Promise.all(['dist/icons', 'dist/licenses'].map(directory => mkdir(directory, { recursive: true })));
  await Promise.all([
    cp('src/index.html', 'dist/index.html'),
    cp('src/styles.css', 'dist/styles.css'),
    cp('src/tool.svg', 'dist/icons/tool.svg'),
    cp('node_modules/fflate/LICENSE', 'dist/licenses/fflate.txt'),
    build({ entryPoints: ['src/main.ts'], outfile: 'dist/main.js', bundle: true, platform: 'browser', target: 'es2022', minify: true, legalComments: 'linked' }),
  ]);
}
