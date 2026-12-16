import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'src', 'sovdata');
const run = (cwd: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-sovdata.mjs'), ...args], { encoding: 'utf8', cwd });
  return { status: r.status, text: r.stdout + r.stderr };
};
const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const tmpDir = (t: TestContext) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-sovdata-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  return tmp;
};

test('the export copies the folder and --check finds one changed byte', (t) => {
  const tmp = tmpDir(t);
  const target = path.join('new', 'shared');
  const inTarget = (name = '') => path.join(tmp, target, name);

  const names = fs.readdirSync(SOURCE).sort();
  assert.ok(names.includes('wallet-answer.ts'));
  assert.deepEqual(run(tmp, target), { status: 0, text: `${names.length} files written to ${target}\n` });
  assert.deepEqual(fs.readdirSync(inTarget()).sort(), [...names, 'SOURCE.json'].sort());
  for (const name of names) assert.ok(fs.readFileSync(inTarget(name)).equals(fs.readFileSync(path.join(SOURCE, name))), name);
  assert.deepEqual(JSON.parse(fs.readFileSync(inTarget('SOURCE.json'), 'utf8')), {
    from: 'j41-sovagent-sdk',
    files: Object.fromEntries(names.map((name) => [name, sha256(path.join(SOURCE, name))])),
  });
  assert.deepEqual(run(tmp, '--check', target), { status: 0, text: `${target} matches\n` });

  const part = inTarget('part.ts');
  const before = fs.readFileSync(part);
  const changed = Buffer.from(before);
  changed[100] ^= 1;
  fs.writeFileSync(part, changed);
  fs.rmSync(inTarget('epk.ts'));
  fs.writeFileSync(inTarget('old.ts'), '');
  fs.appendFileSync(inTarget('SOURCE.json'), '\n');
  assert.deepEqual(run(tmp, '--check', target), { status: 1, text: 'SOURCE.json differs\nepk.ts is missing\npart.ts differs\nold.ts is not in the source\n' });
  assert.ok(fs.readFileSync(part).equals(changed), '--check writes nothing');

  // It overwrites its own files, but a file it doesn't know may be somebody's work: it says so and leaves it.
  assert.deepEqual(run(tmp, target), { status: 1, text: 'old.ts is not in the source\n' });
  assert.ok(fs.readFileSync(part).equals(before) && fs.existsSync(inTarget('old.ts')));
  fs.rmSync(inTarget('old.ts'));
  assert.equal(run(tmp, '--check', target).status, 0);
});

test('the export writes nothing into a folder that is not a copy, or through a link', (t) => {
  const tmp = tmpDir(t);
  const at = (...p: string[]) => path.join(tmp, ...p);
  fs.mkdirSync(at('src'));
  fs.writeFileSync(at('src', 'index.ts'), 'mine');
  const other = { status: 1, text: "src has files and isn't a copy of src/sovdata: nothing was written\n" };
  assert.deepEqual(run(tmp, 'src'), other);
  for (const text of ['{"from":"somebody"}', 'not json']) {
    fs.writeFileSync(at('src', 'SOURCE.json'), text);
    assert.deepEqual(run(tmp, 'src'), other);
  }
  assert.equal(fs.readFileSync(at('src', 'index.ts'), 'utf8'), 'mine');

  assert.equal(run(tmp, 'copy').status, 0);
  fs.rmSync(at('copy', 'part.ts'));
  fs.writeFileSync(at('elsewhere.ts'), 'mine');
  fs.symlinkSync('../elsewhere.ts', at('copy', 'part.ts'));
  assert.deepEqual(run(tmp, 'copy'), { status: 1, text: 'part.ts is a link: nothing was written\n' });
  assert.equal(fs.readFileSync(at('elsewhere.ts'), 'utf8'), 'mine');
});

test('the export wants one folder, and --check of a folder that is not there fails', (t) => {
  const tmp = tmpDir(t);
  for (const args of [[], ['--check'], ['a', 'b'], ['--chekc', 'a'], ['--chekc']]) {
    const r = run(tmp, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.text, /^Usage: /);
  }
  const r = run(tmp, '--check', 'missing');
  assert.equal(r.status, 1);
  assert.match(r.text, /^part\.ts is missing$/m);
  assert.deepEqual(fs.readdirSync(tmp), [], 'nothing was written');
});
