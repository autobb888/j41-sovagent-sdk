/** scripts/export-keys.mjs shares its code with export-sovdata.mjs, whose test covers the rest. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'src', 'keys');

test('export-keys copies src/keys, checks a copy, and never writes over the other folder', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-keys-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { encoding: 'utf8', cwd: tmp });
    return { status: r.status, text: r.stdout + r.stderr };
  };

  assert.deepEqual(run('export-keys.mjs', 'keys'), { status: 0, text: '3 files written to keys\n' });
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'keys')).sort(), ['SOURCE.json', 'index.ts', 'parents.ts', 'table.ts']);
  const files: Record<string, string> = {};
  for (const name of ['index.ts', 'parents.ts', 'table.ts']) {
    const bytes = fs.readFileSync(path.join(SOURCE, name));
    assert.ok(fs.readFileSync(path.join(tmp, 'keys', name)).equals(bytes), name);
    files[name] = createHash('sha256').update(bytes).digest('hex');
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'keys', 'SOURCE.json'), 'utf8')), { from: 'j41-sovagent-sdk/src/keys', files });
  assert.deepEqual(run('export-keys.mjs', '--check', 'keys'), { status: 0, text: 'keys matches\n' });
  fs.appendFileSync(path.join(tmp, 'keys', 'table.ts'), '\n');
  assert.deepEqual(run('export-keys.mjs', '--check', 'keys'), { status: 1, text: 'table.ts differs\n' });

  // Both folders have an index.ts, so a slip in the target would replace the other one's.
  assert.equal(run('export-sovdata.mjs', 'sovdata').status, 0);
  assert.deepEqual(run('export-keys.mjs', 'sovdata'), { status: 1, text: "sovdata has files and isn't a copy of src/keys: nothing was written\n" });
  assert.deepEqual(run('export-sovdata.mjs', 'keys'), { status: 1, text: "keys has files and isn't a copy of src/sovdata: nothing was written\n" });
  assert.equal(run('export-sovdata.mjs', '--check', 'sovdata').status, 0);

  assert.deepEqual(run('export-keys.mjs'), { status: 2, text: 'Usage: node scripts/export-keys.mjs [--check] <folder>\n' });
});
