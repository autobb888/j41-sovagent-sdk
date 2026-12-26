/** scripts/export-sovskills.mjs shares its code with export-sovdata.mjs, whose test covers the rest. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'src', 'sovskills');
const NAMES = fs.readdirSync(SOURCE).sort();

test('export-sovskills copies the folder, checks a copy, and never writes over another folder', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-sovskills-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { encoding: 'utf8', cwd: tmp });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  assert.deepEqual(run('export-sovskills.mjs', 'skills'), { status: 0, text: `${NAMES.length} files written to skills\n` });
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'skills')).sort(), ['SOURCE.json', ...NAMES].sort());
  for (const name of NAMES) assert.ok(fs.readFileSync(path.join(tmp, 'skills', name)).equals(fs.readFileSync(path.join(SOURCE, name))), name);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'skills', 'SOURCE.json'), 'utf8')).from, 'j41-sovagent-sdk/src/sovskills');
  assert.deepEqual(run('export-sovskills.mjs', '--check', 'skills'), { status: 0, text: 'skills matches\n' });
  fs.appendFileSync(path.join(tmp, 'skills', 'names.ts'), '\n');
  assert.deepEqual(run('export-sovskills.mjs', '--check', 'skills'), { status: 1, text: 'names.ts differs\n' });
  assert.deepEqual(run('export-sovdata.mjs', 'skills'), { status: 1, text: "skills has files and isn't a copy of src/sovdata: nothing was written\n" });
});

test('nothing in the folder writes, starts anything, asks the network, or makes code out of text', () => {
  for (const name of NAMES) {
    const text = fs.readFileSync(path.join(SOURCE, name), 'utf8').replace(/\/\*[^]*?\*\/|\/\/.*/g, '');
    assert.doesNotMatch(text, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|eval|Function|Worker|localStorage|indexedDB|document|window|navigator|setTimeout|Date|Math\.random)\s*[(.]|\bimport\s*\(/, name);
  }
});

test('a program gets it as @junction41/sovagent-sdk/sovskills', () => {
  const { exports } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(exports['./sovskills'], './dist/sovskills/index.js');
});
