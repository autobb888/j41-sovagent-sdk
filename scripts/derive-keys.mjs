/**
 * Writes the addresses in src/keys/table.ts. An address is a hash of its key's name, so the names are all it needs.
 *
 *   node scripts/derive-keys.mjs [file]           fill in every address
 *   node scripts/derive-keys.mjs --check [file]   exit 1 and name each key whose address is another one
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const { getDataKey } = createRequire(import.meta.url)('verus-typescript-primitives');
const args = process.argv.slice(2);
const check = args[0] === '--check';
const [file = path.join(import.meta.dirname, '..', 'src', 'keys', 'table.ts'), ...rest] = check ? args.slice(1) : args;
if (rest.length > 0 || file.startsWith('-')) {
  console.error('Usage: node scripts/derive-keys.mjs [--check] [file]');
  process.exit(2);
}

const table = fs.readFileSync(file, 'utf8');
const wrong = [];
/** The key's text with its addresses; a key whose text changes had a wrong one. */
const derive = (name, line, right) => {
  if (line !== right) wrong.push(name);
  return right;
};
const idOf = (name) => getDataKey(name).id;
const [, testnet, mainnet] = table.match(/KEY_OWNER = \{ verustest: '([^']+)', verus: '([^']+)' \}/) ?? [];
if (!testnet) {
  console.error(`${file} has no KEY_OWNER`);
  process.exit(1);
}
const derived = table
  .replace(/\{ name: '([^']+)', address: '[^']*' \}/g, (old, name) => derive(name, old, `{ name: '${name}', address: '${idOf(name)}' }`))
  .replace(/(\{ name: '([^']+)', values: .*) verustest: '[^']*', verus: '[^']*' \}/g, (row, start, name) =>
    derive(name, row, `${start} verustest: '${idOf(`${testnet}.vrsctest::${name}`)}', verus: '${idOf(`${mainnet}.vrsc::${name}`)}' }`));

if (check && wrong.length > 0) {
  console.error(wrong.join('\n'));
  process.exit(1);
}
if (!check) fs.writeFileSync(file, derived);
console.log(check ? 'Every address is the one of its name' : `${wrong.length} keys written to ${file}`);
