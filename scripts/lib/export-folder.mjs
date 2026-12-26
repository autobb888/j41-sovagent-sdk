/**
 * The code of the export-*.mjs scripts: hands a part of this package to another repo, or checks a copy of it.
 *
 * `from` is the mark in SOURCE.json by which a part knows its own copies: one per part. `script` is the part of the script's
 * name after `export-`.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');

/** One folder of src/, as it is. */
export function exportFolder({ folder, from, script = folder }) {
  const source = path.join(ROOT, 'src', folder);
  const names = fs.readdirSync(source).filter((name) => name.endsWith('.ts')).sort();
  exportFiles({ files: new Map(names.map((name) => [name, fs.readFileSync(path.join(source, name))])), of: `src/${folder}`, from, script });
}

/** `files`: name in the copy → bytes. `of`: what a person knows them as. `more`: goes into SOURCE.json as well. `args`: `[--check] <folder>`. */
export function exportFiles({ files, of, from, script, more = {}, args = process.argv.slice(2) }) {
  const check = args[0] === '--check';
  const [target] = check ? args.slice(1) : args;
  if (args.length !== (check ? 2 : 1) || target.startsWith('-')) {
    console.error(`Usage: node scripts/export-${script}.mjs [--check] <folder>`);
    process.exit(2);
  }

  const fingerprints = [...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]);
  const manifest = JSON.stringify({ from, ...more, files: Object.fromEntries(fingerprints) }, null, 2) + '\n';
  const expected = new Map([['SOURCE.json', Buffer.from(manifest)], ...files]);
  const isLink = (name) => fs.lstatSync(path.join(target, name), { throwIfNoEntry: false })?.isSymbolicLink() === true;
  /** `a/b/c.ts` → `a`, `a/b`, `a/b/c.ts` */
  const steps = (name) => name.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'));

  /** Why writing here would overwrite somebody's own files, or null. */
  function notOurs() {
    if (!fs.existsSync(target) || fs.readdirSync(target).length === 0) return null;
    const link = [...expected.keys()].flatMap(steps).find(isLink);
    if (link) return `${link} is a link`;
    try {
      if (JSON.parse(fs.readFileSync(path.join(target, 'SOURCE.json'), 'utf8')).from === from) return null;
    } catch { /* below */ }
    return `${target} has files and isn't a copy of ${of}`;
  }

  if (!check) {
    const why = notOurs();
    if (why) {
      console.error(`${why}: nothing was written`);
      process.exit(1);
    }
    for (const [name, bytes] of expected) {
      fs.mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
      fs.writeFileSync(path.join(target, name), bytes);
    }
  }

  const list = (dir) => fs.readdirSync(path.join(target, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? list(path.posix.join(dir, e.name)) : [path.posix.join(dir, e.name)]));
  const there = fs.existsSync(target) ? list('') : [];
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
