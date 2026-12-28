/**
 * Hands the buyer's side of a sealed hire to a website: src/browser-hire/ and all that it imports, in the folders that it has here. The rest of the
 * package stays out of the page.
 *
 *   node scripts/export-browser-hire.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-browser-hire.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * `packages` in SOURCE.json are the ones that it needs, with the versions that this package was checked with. Verus' library isn't in it: the
 * website has it from export-sovdata's side, starts it, and gives it to useVerusLib.
 */
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import { exportFiles } from './lib/export-folder.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const START = 'src/browser-hire/index.ts';
const { browser, dependencies } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const inSource = (file) => file.replace('./dist/', 'src/').replace(/\.js$/, '.ts');
/** For a browser this file stands in the place of that one, under its name. */
const instead = new Map(Object.entries(browser).map(([file, its]) => [inSource(file), inSource(its)]));

const files = new Map();
const packages = {};
(function follow(name) {
  if (files.has(name)) return;
  const bytes = fs.readFileSync(path.join(ROOT, instead.get(name) ?? name));
  files.set(name, bytes);
  for (const { fileName: to } of ts.preProcessFile(bytes.toString('utf8'), true, true).importedFiles) {
    if (to.startsWith('.')) {
      const at = path.posix.join(path.posix.dirname(name), to).replace(/\.js$/, '');
      follow(fs.existsSync(path.join(ROOT, `${at}.ts`)) ? `${at}.ts` : `${at}/index.ts`);
      continue;
    }
    const used = to.split('/').slice(0, to.startsWith('@') ? 2 : 1).join('/');
    if (isBuiltin(to) || !dependencies[used]) throw new Error(`${name} needs ${to}, which a website doesn't have`);
    packages[used] = dependencies[used];
  }
})(START);

exportFiles({
  files: new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, bytes]) => [name.replace(/^src\//, ''), bytes])), of: 'src/browser-hire', from: 'j41-sovagent-sdk/src/browser-hire', script: 'browser-hire',
  more: { packages: Object.fromEntries(Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : 1))) },
});
