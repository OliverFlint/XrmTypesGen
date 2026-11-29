import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validatePackageJson } from '@pptb/validate';

const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const result = await validatePackageJson(manifest, { skipUrlChecks: true });
for (const warning of result.warnings) console.warn(warning);
for (const error of result.errors) console.error(error);
if (result.valid) {
  const distribution = [manifest.main, manifest.icon, 'main.js', 'styles.css', 'licenses/fflate.txt'];
  await Promise.all(['README.md', 'LICENSE', ...distribution.map(name => join('dist', name))].map(file => access(file)));
  console.log('PPTB manifest and distribution files passed local validation.');
} else {
  process.exitCode = 1;
}
