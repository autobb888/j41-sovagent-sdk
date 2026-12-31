/** `schema.rules`: what stands on Junction41's own names for each release, made by scripts/rules-pointer.mjs from the files of that release. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';

const root = path.join(__dirname, '..');
const rules = path.join(root, 'rules');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const run = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'scripts', 'rules-pointer.mjs'), ...args], { encoding: 'utf8' });
/** The script with a web that serves `folder` at `url`. */
function runOnline(folder: string, url: string, ...args: string[]) {
  const web = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rules-web-')), 'web.mjs');
  fs.writeFileSync(web, `import fs from 'node:fs';
    globalThis.fetch = async (asked) => {
      const name = String(asked).startsWith(${JSON.stringify(url)}) ? String(asked).slice(${url.length}) : null;
      const file = ${JSON.stringify(folder)} + '/' + name;
      return name && fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('Not found', { status: 404 });
    };`);
  return spawnSync(process.execPath, ['--import', web, path.join(root, 'scripts', 'rules-pointer.mjs'), ...args], { encoding: 'utf8' });
}
const files = (from: string) => Object.fromEntries(sdk.RULES_FILES.map((name) => [name, new Uint8Array(fs.readFileSync(path.join(from, name)))]));

test('the fingerprint is the one that sha256sum gives', () => {
  const lines = sdk.RULES_FILES.map((name) => `${createHash('sha256').update(fs.readFileSync(path.join(rules, name))).digest('hex')}  ${name}\n`).join('');
  assert.equal(sdk.rulesFingerprint(files(rules)), createHash('sha256').update(lines).digest('hex'));
  assert.equal(sdk.rulesFingerprint(files(rules)), execFileSync('sh', ['-c', `sha256sum ${sdk.RULES_FILES.join(' ')} | sha256sum`], { cwd: rules, encoding: 'utf8' }).slice(0, 64));
  const { 'texts.json': _gone, ...rest } = files(rules);
  assert.throws(() => sdk.rulesFingerprint(rest), /texts\.json/);
});

test('the script makes the value from the files, and what it prints can be read', () => {
  const made = run();
  assert.equal(made.status, 0, made.stderr);
  const [json, hex, ...rest] = made.stdout.trim().split('\n');
  assert.deepEqual(rest, []);
  const pointer = { v: 1, keys: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', url: `https://unpkg.com/@junction41/sovagent-sdk@${version}/rules/`, sha256: sdk.rulesFingerprint(files(rules)) };
  assert.deepEqual(JSON.parse(json), pointer);
  assert.deepEqual(sdk.readRulesPointer(hex), { ok: true, value: pointer, unknown: [] });
});

test('another folder, another address; and what is wrong makes nothing', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-pointer-'));
  for (const name of sdk.RULES_FILES) fs.writeFileSync(path.join(folder, name), `{"of":"${name}"}`);
  const made = run('--folder', folder, '--url', 'https://rules.example.com/1/');
  assert.equal(made.status, 0, made.stderr);
  const pointer = JSON.parse(made.stdout.split('\n')[0]);
  assert.equal(pointer.url, 'https://rules.example.com/1/');
  assert.equal(pointer.sha256, sdk.rulesFingerprint(files(folder)));
  for (const args of [['--folder', folder], ['--url', 'https://rules.example.com/1'], ['--url', 'http://rules.example.com/1/'], ['--else', 'x'], ['--url']]) {
    const no = run(...args);
    assert.notEqual(no.status, 0, args.join(' '));
    assert.equal(no.stdout, '');
  }
  fs.rmSync(path.join(folder, 'texts.json'));
  assert.notEqual(run('--folder', folder, '--url', 'https://rules.example.com/1/').status, 0);
});

test('--check gives the value only when the address has these very files', () => {
  const own = `https://unpkg.com/@junction41/sovagent-sdk@${version}/rules/`;
  const good = runOnline(rules, own, '--check');
  assert.equal(good.status, 0, good.stderr);
  assert.equal(good.stdout, run().stdout);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-other-'));
  for (const name of sdk.RULES_FILES) fs.copyFileSync(path.join(rules, name), path.join(other, name));
  assert.equal(runOnline(other, 'https://rules.example.com/1/', '--check', '--url', 'https://rules.example.com/1/').status, 0);
  fs.appendFileSync(path.join(other, 'schema.json'), ' ');
  const no = [runOnline(other, own, '--check'), runOnline(rules, 'https://unpkg.com/another/', '--check')];
  fs.rmSync(path.join(other, 'schema.json'));
  no.push(runOnline(other, own, '--check'));
  assert.deepEqual(no.map((made) => [made.status, made.stdout]), [[1, ''], [1, ''], [1, '']]);
  assert.match(no[0].stderr, /schema\.json/);
  assert.match(no[2].stderr, /schema\.json.*404/);
});
