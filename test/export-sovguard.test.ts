/** scripts/export-sovguard.mjs: what SovGuard gets of this package, and that it works there without the rest. */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const tmpDir = (t: TestContext) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-sovguard-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  return tmp;
};
const runScript = (script: string, cwd: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { encoding: 'utf8', cwd });
  return { status: r.status, text: r.stdout + r.stderr };
};
const run = (cwd: string, ...args: string[]) => runScript('export-sovguard.mjs', cwd, ...args);
const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))).sort();

test('it hands over SovGuard\'s half and what that needs, and nothing of a hire or of who asks', (t) => {
  const tmp = tmpDir(t);
  const r = run(tmp, 'sealed');
  const at = (...p: string[]) => path.join(tmp, 'sealed', ...p);
  const names = files(at());
  assert.deepEqual(r, { status: 0, text: `${names.length - 1} files written to sealed\n` });
  for (const name of ['src/sealed-hire/sovguard/server.ts', 'src/crypto/seal-v2/wrap.ts', 'src/bs58check.d.ts', 'vendor/veruszsupport/veruszsupport_bg.wasm', 'vectors/vectors.json', 'vectors/check.ts', 'webassembly.d.ts', 'SOURCE.json']) assert.ok(names.includes(name), name);
  assert.deepEqual(names.filter((n) => n.startsWith('src/sealed-hire/')).map((n) => n.slice(16)), [
    'filled.ts', 'format/base58check.ts', 'format/bytes.ts', 'format/errors.ts', 'given.ts', ...['answer', 'bindings', 'content', 'identity-signature', 'make-keys', 'question', 'reasons', 'server'].map((n) => `sovguard/${n}.ts`),
  ]);
  assert.ok(!names.some((n) => /^src\/(client|identity|signing|tx|agent|keys)/.test(n)), names.join());
  for (const name of names.filter((n) => /^(src|vendor)\//.test(n))) assert.ok(fs.readFileSync(at(name)).equals(fs.readFileSync(path.join(ROOT, name))), name);
  // The packages that it needs, with the versions that this one was checked with. Neither comes straight from GitHub.
  const { from, packages } = JSON.parse(fs.readFileSync(at('SOURCE.json'), 'utf8'));
  assert.equal(from, 'j41-sovagent-sdk/src/sealed-hire/sovguard');
  assert.deepEqual(packages, { '@noble/ciphers': '1.3.0', '@noble/curves': '1.9.7', '@noble/hashes': '1.8.0', '@noble/post-quantum': '0.4.1', bs58check: '2.0.0' });

  assert.deepEqual(run(tmp, '--check', 'sealed'), { status: 0, text: 'sealed matches\n' });
  fs.appendFileSync(at('src', 'sealed-hire', 'given.ts'), '\n');
  fs.writeFileSync(at('src', 'extra.ts'), '');
  assert.deepEqual(run(tmp, '--check', 'sealed'), { status: 1, text: 'src/sealed-hire/given.ts differs\nsrc/extra.ts is not in the source\n' });
});

test('it writes over nobody\'s files, and through no link', (t) => {
  const tmp = tmpDir(t);
  fs.mkdirSync(path.join(tmp, 'mine'));
  fs.writeFileSync(path.join(tmp, 'mine', 'a.ts'), 'mine');
  assert.deepEqual(run(tmp, 'mine'), { status: 1, text: "mine has files and isn't a copy of src/sealed-hire/sovguard: nothing was written\n" });
  assert.equal(run(tmp, 'copy').status, 0);
  fs.rmSync(path.join(tmp, 'copy', 'src', 'crypto'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'elsewhere'));
  fs.symlinkSync('../../elsewhere', path.join(tmp, 'copy', 'src', 'crypto'));
  const r = run(tmp, 'copy');
  assert.equal(r.status, 1);
  assert.match(r.text, /^src\/crypto\S* is a link: nothing was written$/m);
  assert.deepEqual(files(path.join(tmp, 'elsewhere')), []);
});

test('the copy compiles with SovGuard\'s settings and holds the vectors on its own', { timeout: 300_000 }, (t) => {
  const tmp = tmpDir(t);
  assert.equal(run(tmp, 'src/sealed').status, 0);
  // Only the packages that it names are there.
  const { packages } = JSON.parse(fs.readFileSync(path.join(tmp, 'src', 'sealed', 'SOURCE.json'), 'utf8'));
  for (const name of [...Object.keys(packages), '@types/node', 'undici-types']) {
    fs.mkdirSync(path.dirname(path.join(tmp, 'node_modules', name)), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'node_modules', name), path.join(tmp, 'node_modules', name));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"x","version":"1.0.0"}');
  // As in SovGuard's repo.
  fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'Node16', moduleResolution: 'Node16', lib: ['ES2022'], outDir: 'dist', rootDir: 'src', strict: true, esModuleInterop: true, skipLibCheck: true, forceConsistentCasingInFileNames: true,
      declaration: true, resolveJsonModule: true, types: ['node'],
    },
    include: ['src/**/*'],
  }));
  const tsc = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', '.'], { cwd: tmp, encoding: 'utf8' });
  assert.equal(tsc.stdout + tsc.stderr, '');
  // tsc copies neither the library nor the vectors.
  for (const name of ['vendor', 'vectors/vectors.json']) fs.cpSync(path.join(tmp, 'src', 'sealed', name), path.join(tmp, 'dist', 'sealed', name), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'run.js'), `
    const at = (p) => require('./dist/sealed/' + p);
    at('vectors/check').checkVectors(at('src/sealed-hire/sovguard/server'), at('vectors/vectors.json')).then(() => console.log('holds'), (e) => { console.error(e); process.exit(1); });
  `);
  const r = spawnSync(process.execPath, ['run.js'], { cwd: tmp, encoding: 'utf8' });
  assert.equal(r.stdout + r.stderr, 'holds\n');
});

test('Junction41 gets the half that asks, which compiles there as CommonJS with the packages that it names, and is no copy of the other half', { timeout: 300_000 }, (t) => {
  const tmp = tmpDir(t);
  assert.equal(runScript('export-sovguard-ask.mjs', tmp, 'src/asking').status, 0);
  assert.deepEqual(runScript('export-sovguard-ask.mjs', tmp, '--check', 'src/asking'), { status: 0, text: 'src/asking matches\n' });
  assert.equal(run(tmp, 'src/asking').status, 1);
  const names = files(path.join(tmp, 'src', 'asking'));
  assert.ok(names.includes('src/sealed-hire/sovguard/ask.ts'));
  assert.ok(!names.some((n) => /(server|make-keys)\.ts$|^src\/(client|identity|signing|tx|agent)\//.test(n)), names.join());
  const { packages } = JSON.parse(fs.readFileSync(path.join(tmp, 'src', 'asking', 'SOURCE.json'), 'utf8'));
  assert.deepEqual(packages, { '@noble/ciphers': '1.3.0', '@noble/curves': '1.9.7', '@noble/hashes': '1.8.0', '@noble/post-quantum': '0.4.1', bs58check: '2.0.0' });
  for (const name of [...Object.keys(packages), '@types/node', 'undici-types']) {
    fs.mkdirSync(path.dirname(path.join(tmp, 'node_modules', name)), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'node_modules', name), path.join(tmp, 'node_modules', name));
  }
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"x","version":"1.0.0","type":"module"}');
  // As in Junction41's repo.
  fs.writeFileSync(path.join(tmp, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, esModuleInterop: true, skipLibCheck: true, forceConsistentCasingInFileNames: true, outDir: 'dist', rootDir: 'src', declaration: true, resolveJsonModule: true },
    include: ['src/**/*'],
  }));
  const tsc = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', '.'], { cwd: tmp, encoding: 'utf8' });
  assert.equal(tsc.stdout + tsc.stderr, '');
  for (const name of ['vendor', 'package.json']) fs.cpSync(path.join(tmp, 'src', 'asking', name), path.join(tmp, 'dist', 'asking', name), { recursive: true });
  const { key } = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'sealed-hire', 'sovguard-vectors.json'), 'utf8')).list.signing[0];
  fs.writeFileSync(path.join(tmp, 'run.mjs'), `
    import ask from './dist/asking/src/sealed-hire/sovguard/ask.js';
    const guard = ask.ownSovguard({ address: 'https://sovguard.test', key: '${key}' }, { fetch: async () => { throw new Error(); } });
    console.log((await ask.askSovguard(guard, { what: 'message', words: ['x'], mode: 'user_chat' }, { timeoutMs: 5000 })).code);
  `);
  const r = spawnSync(process.execPath, ['run.mjs'], { cwd: tmp, encoding: 'utf8' });
  assert.equal(r.stdout + r.stderr, 'no_answer\n');
});
