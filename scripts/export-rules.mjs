/**
 * Hands rules/ to the server, the website and whoever else keeps to it, as export-keys.mjs does with src/keys/.
 *
 *   node scripts/export-rules.mjs <folder> [names]           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-rules.mjs --check <folder> [names]   exit 1 and name each file that isn't the same as here
 *
 * With names, such as `defaults.json door.json`, only those: the dispatcher takes these two.
 * rules/api.json stays out: it comes from the server and goes nowhere from here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { exportFiles } from './lib/export-folder.mjs';

const RULES = path.join(import.meta.dirname, '..', 'rules');
const all = fs.readdirSync(RULES, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.relative(RULES, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/')).filter((name) => name !== 'api.json').sort();
const args = process.argv.slice(2);
const wanted = args.splice(args[0] === '--check' ? 2 : 1);
const unknown = wanted.filter((name) => !all.includes(name));
if (unknown.length > 0) {
  console.error(`rules/ has no ${unknown.join(', ')}`);
  process.exit(2);
}
const names = wanted.length > 0 ? all.filter((name) => wanted.includes(name)) : all;

exportFiles({ args, files: new Map(names.map((name) => [name, fs.readFileSync(path.join(RULES, name))])), of: 'rules', from: 'j41-sovagent-sdk/rules', script: 'rules' });
