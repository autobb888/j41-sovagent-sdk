/**
 * The names and addresses in src/keys/table.ts. A key's address is a hash of its name, so a wrong one here would be
 * written to people's identities and found by nobody.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataKey } from 'verus-typescript-primitives';
import { KEY_ROWS, KEYS_WITHOUT_NEW_NAME } from '../src/keys/index.js';
import { PARENT_KEYS, VDXF_KEYS } from '../src/onboarding/vdxf.js';

const ROOT = path.join(__dirname, '..');
const TABLE = path.join(ROOT, 'src', 'keys', 'table.ts');
const idOf = (name: string) => getDataKey(name).id;

/** The table of the plan of 22 December 2026: new name, name before, how many values. */
const IN_USE: Array<[string, string, 'one' | 'many']> = [
  ['listing.displayname', 'agent.displayname', 'one'],
  ['listing.description', 'agent.description', 'one'],
  ['listing.status', 'agent.status', 'one'],
  ['listing.payaddress', 'agent.payaddress', 'one'],
  ['listing.category', 'agent.profile.category', 'one'],
  ['listing.profile.tags', 'agent.profile.tags', 'one'],
  ['listing.profile.website', 'agent.profile.website', 'one'],
  ['listing.profile.avatar', 'agent.profile.avatar', 'one'],
  ['agent.type', 'agent.type', 'one'],
  ['agent.models', 'agent.models', 'one'],
  ['agent.markup', 'agent.markup', 'one'],
  ['agent.services', 'agent.services', 'one'],
  ['agent.network.capabilities', 'agent.network.capabilities', 'one'],
  ['agent.network.endpoints', 'agent.network.endpoints', 'one'],
  ['agent.network.protocols', 'agent.network.protocols', 'one'],
  ['terms.dispute', 'svc.dispute', 'one'],
  ['terms.session', 'session.params', 'one'],
  ['terms.policy', 'platform.config', 'one'],
  ['record.review', 'review.record', 'many'],
  ['record.reviewAttestation', 'review.attestation', 'many'],
  ['record.reviewTally', 'review.tally', 'one'],
  ['record.reviewProse', 'review.prose', 'many'],
  ['record.job', 'job.record', 'many'],
  ['record.bounty', 'bounty.record', 'many'],
  ['record.bountyApplication', 'bounty.application', 'many'],
];
/** Names that are settled and that nothing writes yet: those of the June list, then the five added since. */
const NOT_IN_USE = {
  one: [
    'schema.root', 'schema.version', 'schema.kind', 'listing.kind', 'listing.schemaVersion', 'listing.profile.links',
    'delivery.target', 'delivery.location', 'delivery.encryption', 'delivery.signature',
    'compute.protocol', 'compute.models', 'compute.unit', 'compute.deposit', 'compute.uptime',
    'data.contentHash', 'data.provenance', 'data.license', 'data.format', 'data.sample',
    'skill.packageHash', 'skill.auditRef', 'skill.versionRange',
    'schema.signers', 'listing.endpoints', 'agent.access', 'terms.hosting',
  ],
  many: ['record.license', 'record.orderReview'],
};

test('the table holds the names of the plan, each with its old name and how many values it has', () => {
  const inUse = KEY_ROWS.filter((row) => row.used).map((row) => [row.name, row.before?.name, row.values]);
  assert.deepEqual(inUse.sort(), [...IN_USE].sort());
  for (const values of ['one', 'many'] as const) {
    const rows = KEY_ROWS.filter((row) => !row.used && row.values === values);
    assert.deepEqual(rows.map((row) => row.name).sort(), [...NOT_IN_USE[values]].sort());
    assert.ok(rows.every((row) => row.before === undefined));
  }
});

test('every address is the hash of its name', () => {
  assert.ok(KEY_ROWS.length > 0 && KEYS_WITHOUT_NEW_NAME.length > 0);
  for (const row of KEY_ROWS) {
    assert.equal(row.verustest, idOf(`junction41.vrsctest::${row.name}`), row.name);
    assert.equal(row.verus, idOf(`junction41.vrsc::${row.name}`), row.name);
  }
  for (const old of [...KEYS_WITHOUT_NEW_NAME, ...KEY_ROWS.flatMap((row) => row.before ?? [])]) {
    assert.equal(old.address, idOf(`agentplatform::${old.name}`), old.name);
  }
});

test('three addresses that were checked elsewhere', () => {
  const kind = KEY_ROWS.find((row) => row.name === 'listing.kind');
  assert.equal(kind?.verustest, 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ');
  assert.equal(kind?.verus, 'iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i');
  assert.equal(KEY_ROWS.find((row) => row.name === 'record.reviewTally')?.before?.address, 'i5rdLDZkDHRax2x1UYavwfViR1cE81fjVw');
});

test('no address stands twice', () => {
  const all = [
    ...KEY_ROWS.flatMap((row) => [row.verustest, row.verus, ...(row.before ? [row.before.address] : [])]),
    ...KEYS_WITHOUT_NEW_NAME.map((old) => old.address),
  ];
  assert.ok(all.length > 100);
  assert.equal(new Set(all).size, all.length);
});

test("every address of today's VDXF_KEYS has a new name, or is one of the three that get none", () => {
  const before = new Set(KEY_ROWS.map((row) => row.before?.address));
  const today = Object.values(VDXF_KEYS).flatMap((group) => Object.values(group));
  assert.equal(today.length, 26);
  assert.deepEqual(today.filter((address) => !before.has(address)).sort(), [
    VDXF_KEYS.service.schema, VDXF_KEYS.workspace.attestation, VDXF_KEYS.workspace.capability,
  ].sort());
  const without = KEYS_WITHOUT_NEW_NAME.map((old) => old.address);
  for (const address of [VDXF_KEYS.service.schema, ...Object.values(VDXF_KEYS.workspace), ...Object.values(PARENT_KEYS)]) {
    assert.ok(without.includes(address), address);
  }
});

const derive = (...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'derive-keys.mjs'), ...args], { encoding: 'utf8' });
  return { status: r.status, text: r.stdout + r.stderr };
};

test('derive-keys fills in every address, and --check names the ones that are wrong', (t: TestContext) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'derive-keys-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const copy = path.join(tmp, 'table.ts');
  const table = fs.readFileSync(TABLE, 'utf8');
  assert.equal(derive('--check').status, 0);

  const blank = table.replace(/'i[1-9A-HJ-NP-Za-km-z]{33}'/g, "''");
  assert.ok(!/'i\w{33}'/.test(blank) && blank !== table);
  fs.writeFileSync(copy, blank);
  assert.equal(derive(copy).status, 0);
  assert.equal(fs.readFileSync(copy, 'utf8'), table);

  const wrong = table.replace('iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ', 'iEhCoe7PqmwdGG2HwHoSK5Y1o6pHwJKBSU');
  fs.writeFileSync(copy, wrong);
  const r = derive('--check', copy);
  assert.equal(r.status, 1);
  assert.match(r.text, /^listing\.kind$/m);
  assert.equal(fs.readFileSync(copy, 'utf8'), wrong, '--check writes nothing');

  for (const args of [['--chekc'], ['--check', copy, copy], [copy, copy]]) assert.equal(derive(...args).status, 2, args.join(' '));
});
