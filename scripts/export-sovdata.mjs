/**
 * Hands src/sovdata/ to another repo.
 *
 *   node scripts/export-sovdata.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovdata.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * SOURCE.json lets the other repo check its copy without this one. Nothing is ever deleted: a file that is no longer
 * in the source is named, and is yours to remove.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = path.join(import.meta.dirname, '..', 'src', 'sovdata');
const args = process.argv.slice(2);
const check = args[0] === '--check';
const [target] = check ? args.slice(1) : args;
if (args.length !== (check ? 2 : 1) || target.startsWith('-')) {
  console.error('Usage: node scripts/export-sovdata.mjs [--check] <folder>');
  process.exit(2);
}

const files = new Map(
  fs.readdirSync(SOURCE).filter((name) => name.endsWith('.ts')).sort().map((name) => [name, fs.readFileSync(path.join(SOURCE, name))]),
);
const fingerprints = [...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]);
const manifest = JSON.stringify({ from: 'j41-sovagent-sdk', files: Object.fromEntries(fingerprints) }, null, 2) + '\n';
const expected = new Map([['SOURCE.json', Buffer.from(manifest)], ...files]);

if (!check) {
  fs.mkdirSync(target, { recursive: true });
  for (const [name, bytes] of expected) fs.writeFileSync(path.join(target, name), bytes);
}

const there = fs.existsSync(target) ? fs.readdirSync(target) : [];
const problems = [];
for (const [name, bytes] of expected) {
  if (!there.includes(name)) problems.push(`${name} is missing`);
  else if (!fs.readFileSync(path.join(target, name)).equals(bytes)) problems.push(`${name} differs`);
}
for (const name of there) if (!expected.has(name)) problems.push(`${name} is not in the source`);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(check ? `${target} matches` : `${files.size} files written to ${target}`);
