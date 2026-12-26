/**
 * Hands rules/ to the server, the website and whoever else keeps to it, as export-keys.mjs does with src/keys/.
 *
 *   node scripts/export-rules.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-rules.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * rules/api.json stays out: it comes from the server and goes nowhere from here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { exportFiles } from './lib/export-folder.mjs';

const RULES = path.join(import.meta.dirname, '..', 'rules');
const names = fs.readdirSync(RULES, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.relative(RULES, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/')).filter((name) => name !== 'api.json').sort();

exportFiles({ files: new Map(names.map((name) => [name, fs.readFileSync(path.join(RULES, name))])), of: 'rules', from: 'j41-sovagent-sdk/rules', script: 'rules' });
