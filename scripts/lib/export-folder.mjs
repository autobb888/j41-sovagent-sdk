/**
 * The code of the export-*.mjs scripts: hands one folder of src/ to another repo, or checks a copy of it.
 *
 * `from` is the mark in SOURCE.json by which a folder knows its own copies: one per folder. `script` is the part of the
 * script's name after `export-`, where it isn't the folder's.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function exportFolder({ folder, from, script = folder }) {
  const SOURCE = path.join(import.meta.dirname, '..', '..', 'src', folder);
  const args = process.argv.slice(2);
  const check = args[0] === '--check';
  const [target] = check ? args.slice(1) : args;
  if (args.length !== (check ? 2 : 1) || target.startsWith('-')) {
    console.error(`Usage: node scripts/export-${script}.mjs [--check] <folder>`);
    process.exit(2);
  }

  const files = new Map(
    fs.readdirSync(SOURCE).filter((name) => name.endsWith('.ts')).sort().map((name) => [name, fs.readFileSync(path.join(SOURCE, name))]),
  );
  const fingerprints = [...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]);
  const manifest = JSON.stringify({ from, files: Object.fromEntries(fingerprints) }, null, 2) + '\n';
  const expected = new Map([['SOURCE.json', Buffer.from(manifest)], ...files]);

  /** Why writing here would overwrite somebody's own files, or null. */
  function notOurs() {
    const names = fs.existsSync(target) ? fs.readdirSync(target) : [];
    if (names.length === 0) return null;
    const link = names.find((name) => expected.has(name) && fs.lstatSync(path.join(target, name)).isSymbolicLink());
    if (link) return `${link} is a link`;
    try {
      if (JSON.parse(fs.readFileSync(path.join(target, 'SOURCE.json'), 'utf8')).from === from) return null;
    } catch { /* below */ }
    return `${target} has files and isn't a copy of src/${folder}`;
  }

  if (!check) {
    const why = notOurs();
    if (why) {
      console.error(`${why}: nothing was written`);
      process.exit(1);
    }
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
}
