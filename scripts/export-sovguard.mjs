/**
 * Hands SovGuard its half of the sealed questions: src/sealed-hire/sovguard/server.ts and every file that it needs, the Verus
 * library, and the vectors with their check. Not the half that asks (export-sovguard-ask.mjs), and nothing of the formats of a hire.
 *
 *   node scripts/export-sovguard.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovguard.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * The files keep their places to each other, since the library is found from where the code lies: copy vendor/ beside the
 * compiled code too. SOURCE.json names the packages that it needs, with the versions that it was checked with.
 */
import { exportFiles } from './lib/export-folder.mjs';
import { halfOf, read } from './lib/sovguard-half.mjs';

const { files, packages } = halfOf('src/sealed-hire/sovguard/server.ts');
exportFiles({
  files: new Map([
    ...files,
    ['webassembly.d.ts', read('scripts/lib/webassembly.d.ts')],
    ['vectors/check.ts', read('test/sealed-hire/sovguard-check.ts')],
    ['vectors/vectors.json', read('test/sealed-hire/sovguard-vectors.json')],
  ]),
  of: 'src/sealed-hire/sovguard', from: 'j41-sovagent-sdk/src/sealed-hire/sovguard', script: 'sovguard', more: { packages },
});
