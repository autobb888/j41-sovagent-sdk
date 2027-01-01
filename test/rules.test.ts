/** rules/: made from the code, held against it, and the same for every program that takes a copy. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';

const ROOT = path.join(__dirname, '..');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', name), 'utf8'));
const run = (cwd: string, script: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(cwd, 'scripts', script), ...args], { encoding: 'utf8' });
  return { status: r.status, text: r.stdout + r.stderr };
};
const texts: any[] = read('texts.json').texts;
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

test('every text is what the package builds, and has the form that is written down', () => {
  assert.ok(texts.length >= 45);
  let built = 0;
  for (const text of texts) {
    assert.ok(text.examples.length >= (text.state === 'used' ? 2 : 1), text.id);
    for (const example of text.examples) {
      if (text.form === 'line') assert.match(example.text, new RegExp(text.pattern), text.id);
      if (example.hash) assert.equal(example.hash, sha(example.text), text.id);
      const build = (sdk as any)[text.builder ?? ''];
      if (build) assert.equal(build(...example.input), example.text, text.id);
      if (build) built += 1;
    }
  }
  assert.ok(built >= 45, `${built} examples`);
});

test('no text has an apostrophe of its own: the console of Verus Desktop can\'t take one', () => {
  const own = texts.flatMap((t: any) => (t.pieces ?? []).filter((p: any) => String(p.text ?? '').includes("'")).map(() => t.id));
  assert.deepEqual(own, []);
});

test('every text says how old it may be', () => {
  const age = (id: string) => texts.find((t) => t.id === id).maxAge;
  for (const text of texts) {
    assert.ok('maxAge' in text, text.id);
    if (text.maxAge) assert.deepEqual(Object.keys(text.maxAge), ['old', 'ahead'], text.id);
  }
  assert.deepEqual(age('J41-JOB'), { old: 600, ahead: 300 });
  assert.deepEqual(age('J41-REVIEW'), { old: 86400, ahead: 300 });
  for (const id of ['J41-ACCESS-REQUEST', 'J41-COMPUTE-ATTACH', 'J41-DATA-OPEN', 'registration']) assert.deepEqual(age(id), { old: 300, ahead: 300 }, id);
  assert.deepEqual(age('J41-ACCEPT|v:2'), { old: null, ahead: 300 });
  assert.equal(age('J41-SHIELDED-PAY'), null);
});

test('a number that a seller can change stands in the editions alone, and schema.json points there', () => {
  const { editions, termRules, junction41 } = read('defaults.json');
  for (const edition of editions) {
    for (const [name, value] of Object.entries({ ...edition.terms, ...edition.other })) if (typeof value === 'number' && value > 0) assert.ok(termRules[name]?.rule, `${edition.id}: ${name}`);
  }
  for (const twice of ['look', 'look-long', 'look-data', 'redo-data', 'send-back']) assert.ok(!(twice in junction41), twice);
  const fields: Array<{ what: string }> = Object.values({ ...read('schema.json').offer.fields, ...read('schema.json').entry.fields });
  assert.deepEqual(fields.filter((f) => /Nothing there: \d|means \d/.test(f.what)), []);
});

/** A copy of what make-rules reads, so that a file can be spoiled. */
function copy(t: { after(f: () => void): void }): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  for (const name of ['src', 'scripts', 'rules', 'test/fixtures', 'test/sealed-hire']) fs.cpSync(path.join(ROOT, name), path.join(tmp, name), { recursive: true });
  for (const name of ['package.json', 'tsconfig.json']) fs.copyFileSync(path.join(ROOT, name), path.join(tmp, name));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'));
  if (fs.existsSync(path.join(ROOT, 'vendor'))) fs.symlinkSync(path.join(ROOT, 'vendor'), path.join(tmp, 'vendor'));
  return tmp;
}

test('make-rules --check passes here, and names what is wrong anywhere else', (t) => {
  assert.equal(run(ROOT, 'make-rules.mjs', '--check').status, 0, run(ROOT, 'make-rules.mjs', '--check').text);
  const tmp = copy(t);
  const spoil = (name: string, from: string, to: string, says: RegExp) => {
    const file = path.join(tmp, name);
    const was = fs.readFileSync(file, 'utf8');
    assert.ok(was.includes(from), `${name}: ${from}`);
    fs.writeFileSync(file, was.replace(from, to));
    const r = run(tmp, 'make-rules.mjs', '--check');
    fs.writeFileSync(file, was);
    assert.equal(r.status, 1, name);
    assert.match(r.text, says);
  };
  spoil('src/signing/messages.ts', '|I accept this job and commit', '|I accept this job, and commit', /J41-ACCEPT doesn't have the form/);
  spoil('rules/texts.json', '"state": "over"', '"state": "used"', /texts\.json isn't what the code says/);
  spoil('rules/skills.json', '"The zip is damaged."', '"The zip is fine."', /skills\.json isn't what the code says/);
  spoil('src/sovskills/words.ts', 'openBytes: 50 *', 'openBytes: 60 *', /skill-open is 50, and the SDK keeps to 60/);
  spoil('rules/RULES.md', '[`door.json`](door.json), ', '', /RULES\.md names door\.json 0 times/);
  spoil('rules/readers.json', '"junction41": "yes"', '"junction41": "no"', /readers\.json isn't what the code says/);
  spoil('scripts/lib/rules-readers.mjs', "'POST /v1/wanted': ['wanted']", "'POST /v1/wanted': ['card']", /has the kind card, which isn't there/);
  spoil('rules/schema.json', '"values": "each"', '"values": "many"', /schema\.json isn't what the code says/);
  spoil('rules/RULES.md', 'Junction41\'s fee is 5% of', 'Junction41\'s fee is 6% of', /fee is 5 %, and rule 5\.1 says something else/);
  spoil('rules/RULES.md', '**7.4**', '**7.9**', /7\.9 is out of order/);
  spoil('rules/defaults.json', '"refundPercent": null', '"refundPercent": 100', /edition 0: A rule can't promise/);
  spoil('rules/defaults.json', '"value": 2000', '"value": 3000', /order-text is 3000, and the SDK keeps to 2000/);

  spoil('rules/defaults.json', '"redoHours": 24,\n    "extensionPercent": 0,\n    "pause"', '"redoHours": 2,\n    "extensionPercent": 0,\n    "pause"', /edition 2027-01-01: redoHours is 2 hours, and rule 4\.3 says something else/);
  spoil('rules/RULES.md', 'for 60 minutes each', 'for 50 minutes each', /edition 2026-12-28: pauseMinutes is 60 minutes, and rule 6\.3 says something else/);
  spoil('rules/defaults.json', '"account-page": { "value": 1500', '"account-page": { "value": 1600', /account-page is 1600, and the SDK keeps to 1500/);
  spoil('rules/defaults.json', '"type": "number", "what": "When it was seen', '"type": "string", "what": "When it was seen', /dataColumns\.observed_at isn't what the SDK's STANDARD_FIELDS says/);
  spoil('rules/defaults.json', '"address": "iJhC', '"address": "iPiV', /currencies/);
  spoil('rules/door.json', '"redoHours": "If the data', '"redoHours": "If your data', /terms\.data isn't what termsLines says/);
  spoil('rules/door.json', '"whatRented": "The computer', '"whatRented": "the computer', /door\.json: delivered has no sentence for what is rented/);
  spoil('rules/door.json', '"whatRented": "The seller', '"whatRented": "the seller', /door\.json: disputed has no sentence for what is rented/);
  spoil('rules/door.json', '"no_time": "They', '"no_hours": "They', /causes are invite_only,no_hours,not_mine, and a seller says invite_only,no_time,not_mine/);
  spoil('rules/door.json', '"dispute": "reason-text"', '"dispute": "dispute-text"', /dispute-text is not in defaults\.json/);
  spoil('scripts/lib/rules-texts.mjs', "'J41-STATUS',", '', /J41-STATUS doesn't say how old it may be/);

  const api = path.join(tmp, 'rules', 'api.json');
  // Each address where something goes in has an entry on who can read it (readers.json).
  const { addresses, noWords } = read('readers.json');
  const known = [...Object.keys(addresses), ...Object.values<string[]>(noWords).flat()].map((name) => ({ method: name.split(' ')[0], path: name.split(' ')[1], for: 'program' }));
  const withRoutes = (...routes: object[]) => { fs.writeFileSync(api, JSON.stringify({ routes })); return run(tmp, 'make-rules.mjs', '--check').text; };
  const get = { method: 'GET', path: '/v1/services', for: 'program' };
  assert.match(withRoutes(get, ...known), /api\.json is there/);
  assert.match(withRoutes(get, ...known, { method: 'POST', path: '/v1/letters', for: 'program', off: true }), /api\.json is there/);
  assert.match(withRoutes(get, ...known, { method: 'POST', path: '/v1/letters', for: 'program' }), /^POST \/v1\/letters is new: say in .* who can read what goes in there\n$/);
  assert.match(withRoutes(get, ...known.slice(1)), /^rules\/readers\.json: Junction41 has no POST \/v1\/jobs \(any more\)\n$/);
  fs.writeFileSync(api, JSON.stringify({ routes: [{ method: 'GET', path: '/v1/admin', for: 'own' }] }));
  assert.match(run(tmp, 'make-rules.mjs', '--check').text, /GET \/v1\/admin is our own/);
  // The list comes from the server, so it doesn't go back there.
  assert.equal(run(tmp, 'export-rules.mjs', path.join(tmp, 'copy')).status, 0);
  assert.ok(!fs.existsSync(path.join(tmp, 'copy', 'api.json')) && fs.existsSync(path.join(tmp, 'copy', 'odd', 'offers', 'null.json')));
  assert.equal(run(tmp, 'export-rules.mjs', '--check', path.join(tmp, 'copy')).status, 0);
  fs.appendFileSync(path.join(tmp, 'copy', 'RULES.md'), '\n');
  assert.match(run(tmp, 'export-rules.mjs', '--check', path.join(tmp, 'copy')).text, /RULES\.md differs/);

  // The dispatcher takes two of them.
  const two = [path.join(tmp, 'two'), 'defaults.json', 'door.json'];
  assert.equal(run(tmp, 'export-rules.mjs', ...two).status, 0);
  assert.deepEqual(fs.readdirSync(two[0]).sort(), ['SOURCE.json', 'defaults.json', 'door.json']);
  assert.equal(run(tmp, 'export-rules.mjs', '--check', ...two).status, 0);
  assert.match(run(tmp, 'export-rules.mjs', two[0], 'doors.json').text, /rules\/ has no doors\.json/);
});

test('the package takes rules/ along, and a program finds the files by name', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('rules'));
  assert.equal(pkg.exports['./rules/*'], './rules/*');
  assert.equal(require.resolve('@junction41/sovagent-sdk/rules/defaults.json'), path.join(ROOT, 'rules', 'defaults.json'));
});

test('the edition in force gives the terms of a listing that says nothing', () => {
  const { editions, inForce } = read('defaults.json');
  const terms = sdk.termsOf('agent', editions.find((e: any) => e.id === inForce).terms);
  assert.equal(terms.complainHours?.value, 24);
  assert.equal(terms.refundPercent.value, null);
  assert.deepEqual(editions.map((e: any) => [e.id, e.date]), [['0', null], ['2026-12-28', '2026-12-28'], ['2027-01-01', '2027-01-01']], 'each is named by the day from which it counts');
  assert.equal(inForce, editions.at(-1).id, 'the newest');
  const offer = sdk.termsOf({ v: 1, id: 'page', name: 'A page', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: {} }, editions.find((e: any) => e.id === inForce).terms);
  assert.deepEqual([offer.pause, terms.pause], [{ value: null, by: 'rule' }, undefined], 'a listing in the older form says it by itself');
  assert.equal(sdk.termsLines(offer).some((line: string) => /pause/i.test(line)), false, 'what nobody can do needs no line');
});

test('an edition that hires keep never changes', () => {
  const { editions } = read('defaults.json');
  assert.deepEqual(editions.slice(0, -1).map((e: any) => [e.id, sha(JSON.stringify(e))]), [
    ['0', 'bd69c5882809720a95e2bd9c89e097418a4e61ac7bdbb87e3d576d2512938439'],
    ['2026-12-28', 'f32b0ad458f3213410bd62a235b09299758205f2e0ffad1f4f28c37a84ca1e1c'],
  ]);
});
