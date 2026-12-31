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
import { KEY_OWNER, KEY_ROWS, KEYS_WITHOUT_NEW_NAME } from '../src/keys/index.js';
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
];
/** Those that never had another name. `each`: the newest value of each `id` counts. */
const IN_USE_NEW: Array<[string, 'one' | 'many' | 'each']> = [
  ['schema.rules', 'many'], ['account.page', 'many'], ['account.sovguard', 'one'], ['listing.endpoints', 'one'], ['listing.host', 'one'],
  ['brand.link', 'many'], ['brand.ended', 'many'],
  ['listing.offer', 'each'], ['listing.since', 'one'], ['listing.kind', 'one'], ['listing.sealkeys', 'one'],
];
/** Names that are settled and that nothing writes yet: those of the June list, then those added since. */
const NOT_IN_USE = {
  one: [
    'schema.root', 'schema.version', 'schema.kind', 'listing.schemaVersion', 'listing.profile.links',
    'delivery.target', 'delivery.location', 'delivery.encryption', 'delivery.signature',
    'compute.protocol', 'compute.models', 'compute.unit', 'compute.deposit', 'compute.uptime',
    'data.contentHash', 'data.provenance', 'data.license', 'data.format', 'data.sample',
    'skill.packageHash', 'skill.auditRef', 'skill.versionRange',
    'schema.signers', 'agent.access', 'terms.hosting',
    'listing.keybinding', 'listing.access',
  ],
  many: ['record.bounty', 'record.bountyApplication', 'record.license', 'record.orderReview', 'brand.profile', 'brand.checked', 'account.plan'],
  each: [],
};

test('the table holds the names of the plan, each with its old name and how many values it has', () => {
  const inUse = KEY_ROWS.filter((row) => row.used).map((row) => [row.name, row.before?.map((old) => old.name), row.values]);
  assert.deepEqual(inUse.sort(), [
    ...IN_USE.map(([name, before, values]) => [name, [`agentplatform::${before}`], values]),
    ...IN_USE_NEW.map(([name, values]) => [name, undefined, values]),
  ].sort());
  for (const values of ['one', 'many', 'each'] as const) {
    const rows = KEY_ROWS.filter((row) => !row.used && row.values === values);
    assert.deepEqual(rows.map((row) => row.name).sort(), [...NOT_IN_USE[values]].sort());
    assert.deepEqual(rows.filter((row) => row.before).map((row) => row.name).sort(), values === 'many' ? ['record.bounty', 'record.bountyApplication'] : []);
  }
});

/** The audit of 29 December 2026: no program writes these and none reads them, so they leave the list on the owner's VerusID. The page of a brand went to account.page. */
const DROPPED = [
  'agent.access', 'brand.profile', 'compute.deposit', 'compute.models', 'compute.protocol', 'compute.unit', 'compute.uptime',
  'data.contentHash', 'data.format', 'data.license', 'data.provenance', 'data.sample',
  'delivery.encryption', 'delivery.location', 'delivery.signature', 'delivery.target', 'listing.profile.links', 'listing.schemaVersion',
  'record.bounty', 'record.bountyApplication', 'record.license', 'schema.kind', 'schema.root', 'schema.signers', 'schema.version',
  'skill.auditRef', 'skill.packageHash', 'skill.versionRange', 'terms.hosting',
];
/** Planned, but their form isn't settled. A name can't be changed once it is on chain, so they aren't written yet. */
const WAITING = ['account.plan', 'brand.checked', 'listing.access', 'listing.keybinding', 'record.orderReview'];

test('a name that nothing uses says whether it is dropped or waits, and one in use says neither', () => {
  const named = (state: string) => KEY_ROWS.filter((row) => row.state === state).map((row) => row.name).sort();
  assert.deepEqual(named('dropped'), DROPPED);
  assert.deepEqual(named('waits'), WAITING);
  assert.deepEqual(KEY_ROWS.filter((row) => row.used && row.state).map((row) => row.name), []);
  // Written, or about to be: these stand on the owner's VerusID once the list is published again.
  assert.equal(KEY_ROWS.filter((row) => !row.state).length, 34);
});

test('the rules for others leave out what is dropped', () => {
  const { keys } = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'schema.json'), 'utf8')) as { keys: Array<{ name: string }> };
  assert.deepEqual(keys.map((key) => key.name).sort(), KEY_ROWS.filter((row) => row.state !== 'dropped').map((row) => row.name).sort());
});

test('every address is the hash of its name', () => {
  assert.ok(KEY_ROWS.length > 0 && KEYS_WITHOUT_NEW_NAME.length > 0);
  for (const row of KEY_ROWS) {
    assert.equal(row.verustest, idOf(`agentplatform.vrsctest::${row.name}`), row.name);
    assert.equal(row.verus, idOf(`junction41.vrsc::${row.name}`), row.name);
  }
  for (const old of [...KEYS_WITHOUT_NEW_NAME, ...KEY_ROWS.flatMap((row) => row.before ?? [])]) {
    assert.match(old.name, /^agentplatform::[a-z.]+$/);
    assert.equal(old.address, idOf(old.name), old.name);
  }
});

test('the names belong to agentplatform@ on testnet and to junction41@ on mainnet', () => {
  assert.deepEqual(KEY_OWNER, { verustest: 'agentplatform', verus: 'junction41' });
  for (const row of KEY_ROWS) {
    assert.equal(getDataKey(`${KEY_OWNER.verustest}.vrsctest::${row.name}`).namespace, 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', row.name);
    assert.equal(getDataKey(`${KEY_OWNER.verus}.vrsc::${row.name}`).namespace, 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR', row.name);
  }
});

test('three addresses that were checked elsewhere', () => {
  assert.equal(idOf('agentplatform.vrsctest::job.record'), 'i72KqLiphK2CNZ5n8EqQY6LBSfi7Lrff9Z');
  assert.equal(KEY_ROWS.find((row) => row.name === 'listing.kind')?.verus, 'iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i');
  assert.equal(KEY_ROWS.find((row) => row.name === 'record.reviewTally')?.before?.[0].address, 'i5rdLDZkDHRax2x1UYavwfViR1cE81fjVw');
});

test('agentplatform::x and agentplatform.vrsctest::x look alike and are different keys', () => {
  const ours = new Set(KEY_ROWS.map((row) => row.verustest));
  const without = (name: string) => idOf(`agentplatform::${name}`);
  for (const row of KEY_ROWS) {
    assert.notEqual(row.verustest, without(row.name), row.name);
    assert.ok(!ours.has(without(row.name)), row.name);
    for (const old of row.before ?? []) {
      assert.ok(!ours.has(old.address), old.name);
      assert.notEqual(old.address, idOf(old.name.replace('agentplatform::', 'agentplatform.vrsctest::')), old.name);
    }
  }
});

test('no address stands twice', () => {
  const all = [
    ...KEY_ROWS.flatMap((row) => [row.verustest, row.verus, ...(row.before ?? []).map((old) => old.address)]),
    ...KEYS_WITHOUT_NEW_NAME.map((old) => old.address),
  ];
  assert.ok(all.length > 100);
  assert.equal(new Set(all).size, all.length);
});

test("every address of today's VDXF_KEYS has a new name, or is one of the three that get none", () => {
  const before = new Set(KEY_ROWS.flatMap((row) => row.before ?? []).map((old) => old.address));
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

  const wrong = table.replace('iFG74PPUGNpq695hXXHJi6coBrE26myWim', 'iEhCoe7PqmwdGG2HwHoSK5Y1o6pHwJKBSU');
  fs.writeFileSync(copy, wrong);
  const r = derive('--check', copy);
  assert.equal(r.status, 1);
  assert.match(r.text, /^listing\.kind$/m);
  assert.equal(fs.readFileSync(copy, 'utf8'), wrong, '--check writes nothing');

  for (const args of [['--chekc'], ['--check', copy, copy], [copy, copy]]) assert.equal(derive(...args).status, 2, args.join(' '));
});
