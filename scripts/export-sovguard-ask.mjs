/**
 * Hands Junction41 the half that asks SovGuard: src/sealed-hire/sovguard/ask.ts and every file that it needs, and the Verus
 * library. Junction41 asks SovGuard a question of its own every 30 seconds, to know whether it is there.
 *
 *   node scripts/export-sovguard-ask.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovguard-ask.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * The code is CommonJS, and Junction41's isn't: the package.json in the copy says so, to the compiler and to Node. The build
 * there has to put it and vendor/ beside the compiled code. SOURCE.json names the packages, as in export-sovguard.mjs.
 */
import { exportFiles } from './lib/export-folder.mjs';
import { halfOf } from './lib/sovguard-half.mjs';

const { files, packages } = halfOf('src/sealed-hire/sovguard/ask.ts');
exportFiles({
  files: new Map([...files, ['package.json', Buffer.from('{ "type": "commonjs" }\n')]]),
  of: 'src/sealed-hire/sovguard/ask.ts', from: 'j41-sovagent-sdk/src/sealed-hire/sovguard/ask', script: 'sovguard-ask', more: { packages },
});
