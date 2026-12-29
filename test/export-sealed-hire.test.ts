/** scripts/export-sealed-hire.mjs shares its code with export-sovdata.mjs, whose test covers the rest. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'src', 'sealed-hire', 'format');
const NAMES = fs.readdirSync(SOURCE).sort();

test('export-sealed-hire copies the formats of a sealed hire, checks a copy, and never writes over another folder', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-sealed-hire-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { encoding: 'utf8', cwd: tmp });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  assert.deepEqual(run('export-sealed-hire.mjs', 'hire'), { status: 0, text: `${NAMES.length} files written to hire\n` });
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'hire')).sort(), ['SOURCE.json', ...NAMES].sort());
  for (const name of NAMES) assert.ok(fs.readFileSync(path.join(tmp, 'hire', name)).equals(fs.readFileSync(path.join(SOURCE, name))), name);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'hire', 'SOURCE.json'), 'utf8')).from, 'j41-sovagent-sdk/src/sealed-hire/format');
  assert.deepEqual(run('export-sealed-hire.mjs', '--check', 'hire'), { status: 0, text: 'hire matches\n' });
  fs.appendFileSync(path.join(tmp, 'hire', 'lines.ts'), '\n');
  assert.deepEqual(run('export-sealed-hire.mjs', '--check', 'hire'), { status: 1, text: 'lines.ts differs\n' });
  assert.deepEqual(run('export-keys.mjs', 'hire'), { status: 1, text: "hire has files and isn't a copy of src/keys: nothing was written\n" });
  assert.deepEqual(run('export-sealed-hire.mjs'), { status: 2, text: 'Usage: node scripts/export-sealed-hire.mjs [--check] <folder>\n' });
});

test('the copy works beside those of keys and sovdata: the folder imports its own files, these two and @noble, and nothing of Node', () => {
  // Junction41 holds an order against the listing on the chain with the same code as the buyer's and the seller's program.
  assert.ok(NAMES.includes('listing.ts'));
  for (const name of NAMES) {
    const text = fs.readFileSync(path.join(SOURCE, name), 'utf8');
    for (const [, from] of text.matchAll(/^(?:import|export)[^;]*? from '([^']+)';/gms)) assert.match(from, /^(\.\/[a-z0-9-]+\.js|\.\.\/\.\.\/(keys\/index|sovdata\/canonical)\.js|@noble\/(hashes|curves)\/[a-z0-9]+\.js)$/, `${name}: ${from}`);
    assert.doesNotMatch(text, /\bimport\(|\brequire\(|\bBuffer\b|\bprocess\./, name);
  }
});

test('the package has every function of the folder', async () => {
  const [all, folder] = [await import('../src/index'), await import('../src/sealed-hire/index')];
  for (const name of Object.keys(folder)) assert.ok(name in all, name);
});

test('export-hire-texts copies the texts of a readable hire, which need only the copy of src/sealed-hire/format beside them', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-hire-texts-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-hire-texts.mjs'), ...args], { encoding: 'utf8', cwd: tmp });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  assert.equal(run('signing').status, 0);
  const names = fs.readdirSync(path.join(tmp, 'signing')).filter((name) => name !== 'SOURCE.json');
  assert.ok(names.includes('hire-v1.ts'));
  for (const name of names) {
    const text = fs.readFileSync(path.join(tmp, 'signing', name), 'utf8');
    assert.equal(text, fs.readFileSync(path.join(ROOT, 'src', 'signing', name), 'utf8'));
    for (const [, from] of text.matchAll(/^(?:import|export)[^;]*? from '([^']+)';/gms)) assert.match(from, /^(\.\/((hire|steps)-v1|review-line|verus-name|warning-words)\.js|\.\.\/sealed-hire\/format\/[a-z0-9]+\.js|@noble\/hashes\/[a-z0-9]+\.js)$/, `${name}: ${from}`);
    assert.doesNotMatch(text, /\bimport\(|\brequire\(|\bBuffer\b|\bprocess\./, name);
  }
  assert.deepEqual(run('--check', 'signing'), { status: 0, text: 'signing matches\n' });
  fs.appendFileSync(path.join(tmp, 'signing', 'hire-v1.ts'), '\n');
  assert.deepEqual(run('--check', 'signing'), { status: 1, text: 'hire-v1.ts differs\n' });
});
