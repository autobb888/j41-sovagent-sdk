/** One half of the sealed questions to SovGuard: the file that it starts from, all that this one needs, and the packages. */
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.join(import.meta.dirname, '..', '..');
const VENDOR = 'vendor/veruszsupport';
export const read = (name) => fs.readFileSync(path.join(ROOT, name));

/** `files`: name → bytes, with the Verus library. `packages`: name → the version that this package was checked with. */
export function halfOf(start) {
  const code = new Set();
  const used = new Set();
  (function follow(name) {
    if (code.has(name)) return;
    code.add(name);
    for (const { fileName: to } of ts.preProcessFile(read(name).toString('utf8'), true, true).importedFiles) {
      if (to.startsWith('.')) follow(`${path.posix.join(path.posix.dirname(name), to).replace(/\.js$/, '')}.ts`);
      else if (!isBuiltin(to)) used.add(to.split('/').slice(0, to.startsWith('@') ? 2 : 1).join('/'));
    }
  })(start);

  const { dependencies } = JSON.parse(read('package.json'));
  const odd = [...used].filter((name) => !dependencies[name]);
  if (odd.length > 0) throw new Error(`Not a dependency of this package: ${odd.join(', ')}`);
  return {
    packages: Object.fromEntries([...used].sort().map((name) => [name, dependencies[name]])),
    files: [
      ...[...code, ...(used.has('bs58check') ? ['src/bs58check.d.ts'] : [])].sort().map((name) => [name, read(name)]),
      ...fs.readdirSync(path.join(ROOT, VENDOR)).sort().map((name) => [`${VENDOR}/${name}`, read(`${VENDOR}/${name}`)]),
    ],
  };
}
