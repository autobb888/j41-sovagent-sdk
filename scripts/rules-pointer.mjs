/**
 * Makes the value of `schema.rules` for a release: where the list of keys, the defaults and the signed texts of it are, and their fingerprint.
 * It stands on the names of Junction41, one value for each release, so that whoever reads only the chain finds what the keys mean.
 *
 *   node scripts/rules-pointer.mjs [--folder <folder with the files>] [--url <https address of that folder, ending with />]
 *
 * The first line that it prints is the value as JSON, the second its bytes in hex, as they go on the chain. It writes nothing anywhere.
 * Without --folder it takes rules/ of this checkout, so run it on the commit that was released, or on the unpacked package. Without --url the
 * address is that of the package with the version in package.json beside the folder.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { register } from 'tsx/cjs/api';

const stop = (why) => { console.error(why); process.exit(2); };
const args = process.argv.slice(2);
const said = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--folder', '--url'].includes(args[i]) || !args[i + 1]) stop('Usage: node scripts/rules-pointer.mjs [--folder <folder>] [--url <https address, ending with />]');
  said[args[i]] = args[i + 1];
}

const ROOT = path.join(import.meta.dirname, '..');
const folder = said['--folder'] ?? path.join(ROOT, 'rules');
register();
const load = createRequire(import.meta.url);
const sdk = load(path.join(ROOT, 'src', 'account', 'index.ts'));
const { platformIAddressOf } = load(path.join(ROOT, 'src', 'identity', 'platform-identity.ts'));

function addressOfPackage() {
  try {
    const { name, version } = JSON.parse(fs.readFileSync(path.join(folder, '..', 'package.json'), 'utf8'));
    return `https://unpkg.com/${name}@${version}/rules/`;
  } catch { return stop(`There is no package.json beside ${folder}, so say with --url where these files are.`); }
}
try {
  const files = Object.fromEntries(sdk.RULES_FILES.map((name) => [name, new Uint8Array(fs.readFileSync(path.join(folder, name)))]));
  const pointer = { v: 1, keys: platformIAddressOf('verustest'), url: said['--url'] ?? addressOfPackage(), sha256: sdk.rulesFingerprint(files) };
  const hex = sdk.writeRulesPointer(pointer);
  console.log(`${JSON.stringify(pointer)}\n${hex}`);
} catch (e) { stop(e.message); }
