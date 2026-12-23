/**
 * Hands SovGuard its half of the sealed questions: src/sealed-hire/sovguard/server.ts and every file that it needs, the Verus
 * library, and the vectors with their check. Not the half that asks, and nothing that places, opens or signs a hire.
 *
 *   node scripts/export-sovguard.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovguard.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * The files keep their places to each other, since the library is found from where the code lies: copy vendor/ beside the
 * compiled code too. SOURCE.json names the packages that it needs, with the versions that it was checked with.
 */
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import { exportFiles } from './lib/export-folder.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const START = 'src/sealed-hire/sovguard/server.ts';
const read = (name) => fs.readFileSync(path.join(ROOT, name));

const code = new Set();
const used = new Set();
(function follow(name) {
  if (code.has(name)) return;
  code.add(name);
  for (const { fileName: to } of ts.preProcessFile(read(name).toString('utf8'), true, true).importedFiles) {
    if (to.startsWith('.')) follow(`${path.posix.join(path.posix.dirname(name), to).replace(/\.js$/, '')}.ts`);
    else if (!isBuiltin(to)) used.add(to.split('/').slice(0, to.startsWith('@') ? 2 : 1).join('/'));
  }
})(START);

const { dependencies } = JSON.parse(read('package.json'));
const odd = [...used].filter((name) => !dependencies[name]);
if (odd.length > 0) throw new Error(`Not a dependency of this package: ${odd.join(', ')}`);
const packages = Object.fromEntries([...used].sort().map((name) => [name, dependencies[name]]));

const VENDOR = 'vendor/veruszsupport';
const files = new Map([
  ...[...code, ...(used.has('bs58check') ? ['src/bs58check.d.ts'] : [])].sort().map((name) => [name, read(name)]),
  ...fs.readdirSync(path.join(ROOT, VENDOR)).sort().map((name) => [`${VENDOR}/${name}`, read(`${VENDOR}/${name}`)]),
  ['webassembly.d.ts', read('scripts/lib/webassembly.d.ts')],
  ['vectors/check.ts', read('test/sealed-hire/sovguard-check.ts')],
  ['vectors/vectors.json', read('test/sealed-hire/sovguard-vectors.json')],
]);

exportFiles({ files, of: 'src/sealed-hire/sovguard', from: 'j41-sovagent-sdk/src/sealed-hire/sovguard', script: 'sovguard', more: { packages } });
