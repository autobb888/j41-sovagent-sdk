/** scripts/export-browser-hire.mjs: what a website gets of this package for sealed hires, and that it stands there on its own. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const tmpDir = (t: TestContext) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-browser-hire-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  return tmp;
};
const run = (cwd: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/export-browser-hire.mjs'), ...args], { encoding: 'utf8', cwd });
  return { status: r.status, text: r.stdout + r.stderr };
};
const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))).sort();

test('it hands over the buyer\'s side and what that needs, with the file for a browser in its place', (t) => {
  const tmp = tmpDir(t);
  const r = run(tmp, 'hires');
  const at = (...p: string[]) => path.join(tmp, 'hires', ...p);
  const names = files(at());
  assert.deepEqual(r, { status: 0, text: `${names.length - 1} files written to hires\n` });
  for (const name of ['browser-hire/index.ts', 'browser-hire/hire.ts', 'hires/answers.ts', 'sealed-hire/frames.ts', 'sealed-hire/format/person-key.ts', 'crypto/seal-v2/verus-lib.ts', 'SOURCE.json']) assert.ok(names.includes(name), name);
  const source = (name: string) => fs.readFileSync(path.join(ROOT, 'src', name === 'crypto/seal-v2/verus-lib.ts' ? 'crypto/seal-v2/verus-lib.browser.ts' : name));
  for (const name of names.filter((n) => n !== 'SOURCE.json')) assert.ok(fs.readFileSync(at(name)).equals(source(name)), name);
  // No client, no wallet file, nothing that sends or signs a payment.
  assert.deepEqual(names.filter((n) => /^(tx|agent|chat|privacy|webhook)\//.test(n)), []);
  assert.deepEqual(names.filter((n) => n.startsWith('client/')), ['client/error.ts']);
  const { from, packages } = JSON.parse(fs.readFileSync(at('SOURCE.json'), 'utf8'));
  assert.equal(from, 'j41-sovagent-sdk/src/browser-hire');
  assert.deepEqual(packages, { '@noble/ciphers': '1.3.0', '@noble/curves': '1.9.7', '@noble/hashes': '1.8.0', '@noble/post-quantum': '0.4.1' });

  assert.deepEqual(run(tmp, '--check', 'hires'), { status: 0, text: 'hires matches\n' });
  fs.appendFileSync(at('hires', 'view.ts'), '\n');
  fs.writeFileSync(at('extra.ts'), '');
  assert.deepEqual(run(tmp, '--check', 'hires'), { status: 1, text: 'hires/view.ts differs\nextra.ts is not in the source\n' });
});

test('it writes over nobody\'s files', (t) => {
  const tmp = tmpDir(t);
  fs.mkdirSync(path.join(tmp, 'mine'));
  fs.writeFileSync(path.join(tmp, 'mine', 'a.ts'), 'mine');
  assert.deepEqual(run(tmp, 'mine'), { status: 1, text: "mine has files and isn't a copy of src/browser-hire: nothing was written\n" });
});

test('the copy compiles for a browser: without one type of Node', { timeout: 300_000 }, (t) => {
  const tmp = tmpDir(t);
  assert.equal(run(tmp, 'hires').status, 0);
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ES2022', 'DOM', 'DOM.AsyncIterable'], types: [], strict: true, noEmit: true, skipLibCheck: true }, files: ['hires/browser-hire/index.ts'],
  }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', tmp], { encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout], [0, '']);
});
