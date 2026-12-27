/** Hosted sovagents: who runs one, who is paid for it, and what both signed. By the examples in rules/odd/hosting/, which other programs are tested with as well. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';
import {
  GuestError, authorityFault, buildGuestText, generateKeypair, guestFault, guestFits, guestSigned, payAddressesOf, readGuestText, readListingHost, readRunner, signMessage, writeListingHost,
  type ChainIdentity, type GuestText, type Runner,
} from '../src/index.js';
import { KEY_ROWS } from '../src/keys/index.js';

const ROOT = path.join(__dirname, '..');
const ODD = path.join(ROOT, 'rules', 'odd', 'hosting');
const odd = fs.readdirSync(ODD).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, name), 'utf8')) }));
const [HOST, OWNER] = ['iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW', 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z'];
const TEXT: GuestText = { network: 'verustest', host: HOST, owner: OWNER, name: 'helper.agentplatform@', key: 'RKjCmMgLwXq4Vcpy4C2jeqMZkMW3uynVuU', listing: 'ab'.repeat(32), nonce: 'cd'.repeat(32), ts: 1797000000 };
const OWN: GuestText = { ...TEXT, host: OWNER, listing: null };

for (const one of odd) {
  test(`rules/odd/hosting/${one.name}: ${one.what}`, () => {
    const runs = (): Runner | null | string => { try { return readRunner(one.identity, 'verustest'); } catch (e) { return (e as GuestError).code; } };
    assert.deepEqual(runs(), one.runs);
    if (!one.agreement) return assert.deepEqual(payAddressesOf(one.identity, 'verustest'), one.pays);
    const asked = { identity: one.identity, owner: one.owner, agreement: one.agreement, network: 'verustest' as const, height: one.height };
    assert.equal(guestFault(asked), one.fault);
    assert.equal(guestFits(asked), one.fault === null);
    assert.deepEqual(payAddressesOf(one.identity, 'verustest', { is: one.agreement, owner: one.owner, height: one.height }), one.pays);
  });
}

test('there is an example for each reason, and the one who runs it is never among those who are paid', () => {
  assert.deepEqual([...new Set(odd.filter((o) => 'fault' in o).map((o) => o.fault))].sort(), ['authorities', 'host', 'key', 'owner_locked', 'owner_revoked', 'private_address', 'revoked', 'state', null].sort());
  for (const o of odd) if (o.runs) assert.ok(!o.pays.includes(o.runs.host), o.name);
  for (const o of odd) if (o.runs || 'fault' in o) assert.ok(!o.pays.includes(o.identity.identity.identityaddress) && !o.pays.includes(o.identity.identity.primaryaddresses[0]), `${o.name}: never the sovagent itself`);
});

test('an owner who is another VerusID than the agreed one doesn\'t count as active', () => {
  const right = odd.find((o) => o.name === 'agreed-right.json');
  assert.equal(guestFault({ ...right, owner: { ...right.owner, identity: { ...right.owner.identity, identityaddress: HOST } }, network: 'verustest' }), 'owner_revoked');
});

test('which VerusID may be the right to take something back', () => {
  const id = (more: object = {}, status = 'active'): ChainIdentity => ({ status, identity: { identityaddress: OWNER, primaryaddresses: ['R1'], minimumsignatures: 1, flags: 0, ...more } });
  assert.equal(authorityFault(id(), 1000), null);
  assert.equal(authorityFault(id({}, 'revoked'), 1000), 'revoked');
  assert.equal(authorityFault(id({ flags: 0x8000 }), 1000), 'revoked');
  assert.equal(authorityFault(id({ flags: 2, timelock: 20 }), 1000), 'locked');
  assert.equal(authorityFault(id({ timelock: 1001 }), 1000), 'locked');
  assert.equal(authorityFault(id({ timelock: 1000 }), 1000), null);
  assert.equal(authorityFault(id({ minimumsignatures: 2 }), 1000), 'needs_two_keys');
  assert.equal(authorityFault(id({ minimumsignatures: undefined }), 1000), 'needs_two_keys', 'nobody says that one is enough');
  assert.equal(authorityFault(id({ timelock: 'soon' }), 1000), 'locked', 'what can\'t be read isn\'t open');
});

test('the value for the VerusID is written in one form and read back', () => {
  assert.equal(Buffer.from(writeListingHost(HOST), 'hex').toString(), `{"v":1,"host":"${HOST}"}`);
  assert.deepEqual(readListingHost(writeListingHost(HOST)), { ok: true, value: { v: 1, host: HOST }, unknown: [] });
  assert.throws(() => writeListingHost('bob@'), (e: GuestError) => e instanceof GuestError && e.code === 'GUEST_VALUE' && e.field === 'host');
  assert.deepEqual(KEY_ROWS.filter((r) => r.name === 'listing.host').map((r) => [r.values, r.used]), [['one', false]]);
});

test('the text that both sign, and the one of an owner who runs it from now on', () => {
  assert.equal(buildGuestText(TEXT), `J41-GUEST|v:1|Net:verustest|Host:${HOST}|Owner:${OWNER}|Name:helper.agentplatform@|Key:${TEXT.key}|Listing:${'ab'.repeat(32)}|Nonce:${'cd'.repeat(32)}|Ts:1797000000|The host runs this sovagent and can read every hire. Buyers pay the owner, and only the owner can take it back.`);
  assert.equal(buildGuestText(OWN), `J41-GUEST|v:1|Net:verustest|Host:${OWNER}|Owner:${OWNER}|Name:helper.agentplatform@|Key:${TEXT.key}|Listing:-|Nonce:${'cd'.repeat(32)}|Ts:1797000000|I run this sovagent myself from now on, and buyers pay it at its own address.`);
  for (const p of [TEXT, OWN]) assert.deepEqual(readGuestText(buildGuestText(p)), p);
});

test('nothing is built or read that isn\'t written in the one way', () => {
  for (const [field, wrong] of [
    ['Net', { network: 'test' }], ['Host', { host: 'bob@' }], ['Owner', { owner: 'i1' }], ['Name', { name: 'Helper.agentplatform@' }], ['Name', { name: 'helper@' }], ['Name', { name: 'a|b.agentplatform@' }],
    ['Key', { key: OWNER }], ['Listing', { listing: null }], ['Listing', { listing: 'AB'.repeat(32) }], ['Nonce', { nonce: '1' }], ['Ts', { ts: 1.5 }], ['Ts', { ts: 0 }], ['Listing', { host: OWNER }],
  ] as const) assert.throws(() => buildGuestText({ ...TEXT, ...wrong } as never), (e: GuestError) => e instanceof GuestError && e.code === 'GUEST_VALUE' && e.field === field, `${field} ${JSON.stringify(wrong)}`);
  const good = buildGuestText(TEXT);
  for (const [field, text] of [
    ['kind of text', 'J41-HIRE|v:1'], ['kind of text', undefined], ['kind of text', `${good}${' '.repeat(1000)}`], ['version', good.replace('v:1', 'v:2')], ['fields', `${good}|x`], ['fields', good.replace(/\|Nonce:[^|]+/, '')],
    ['Host', good.replace('Host:', 'host:')], ['Ts', good.replace('Ts:', 'Ts:0')], ['sentence', good.replace('Buyers pay the owner', 'Buyers pay the host')], ['sentence', `${good} `], ['Listing', buildGuestText(OWN).replace('Listing:-', `Listing:${'ab'.repeat(32)}`)],
    ['Listing', good.replace(`Host:${HOST}`, `Host:${OWNER}`)],
  ] as const) assert.throws(() => readGuestText(text), (e: GuestError) => e instanceof GuestError && e.code === 'GUEST_TEXT' && e.field === field, `${field}: ${text}`);
});

test('host and owner sign each for themselves, with the keys of now', () => {
  const [a, b] = [generateKeypair('verustest'), generateKeypair('verustest')];
  const keys = (iaddress: string, k: { address: string }, more = {}) => ({ iaddress, primaryAddresses: [k.address], minimumSignatures: 1, readAt: 1797000100, ...more });
  const text = buildGuestText(TEXT);
  const says = (who: 'host' | 'owner', by: { wif: string }, k: object, more = {}) => {
    const said = guestSigned({ text, who, signature: signMessage(by.wif, text, 'verustest'), keys: k as never, now: 1797000200, ...more });
    return said.ok ? 'ok' : said.why;
  };
  assert.equal(says('host', a, keys(HOST, a)), 'ok');
  assert.equal(says('owner', b, keys(OWNER, b)), 'ok');
  assert.equal(says('owner', a, keys(HOST, a)), 'WRONG_IDENTITY', 'the host can\'t sign for the owner');
  assert.equal(says('owner', a, keys(OWNER, b)), 'TOO_FEW_KEYS');
  assert.equal(says('owner', b, keys(OWNER, b, { isRevoked: true })), 'REVOKED');
  assert.equal(says('owner', b, keys(OWNER, b), { now: 1797000100 + 601 }), 'KEYS_OLD');
});

test('the package gives all of it out, and the folder needs nothing but src/keys/ and src/offers/', () => {
  for (const name of Object.keys(require('../src/guests/index.js'))) assert.ok(name in sdk, name);
  const folder = path.join(ROOT, 'src', 'guests');
  for (const name of fs.readdirSync(folder)) {
    const text = fs.readFileSync(path.join(folder, name), 'utf8');
    for (const [, from] of text.matchAll(/from '([^']+)'/g)) assert.match(from, /^\.\/|^\.\.\/offers\/form\.js$|^\.\.\/keys\/index\.js$/, `${name}: ${from}`);
    assert.doesNotMatch(text, /\bBuffer\b|\bprocess\.|node:/, name);
  }
});

test('the copy for the backend is the same, byte for byte', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'guests-'));
  const run = (...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-guests.mjs'), ...args], { encoding: 'utf8' });
  try {
    assert.equal(run(target).status, 0);
    assert.equal(run('--check', target).status, 0);
    fs.appendFileSync(path.join(target, 'runner.ts'), '\n');
    assert.match(run('--check', target).stderr, /runner\.ts differs/);
  } finally { fs.rmSync(target, { recursive: true, force: true }); }
});
