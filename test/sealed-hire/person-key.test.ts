/** The key of a person for their hires on the website: its number, its constants, and the three secrets of a hire that come out of it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDataKey, toIAddress } from 'verus-typescript-primitives';
import { PERSON_KEY, personKeyNumber } from '../../src/sealed-hire/format/person-key';
import { deriveFromIvk, deriveWith, hireSecrets, rootKey, type Derive } from '../../src/sealed-hire/person-key';
import * as sdk from '../../src/index';

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'person-key.json'), 'utf8'));
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'hex'));
const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const refused = (field: string) => (e: any) => e.name === 'SealedHireError' && e.code === 'HIRE_VALUE' && e.field === field;

/** RFC 5869 by Node, and the writing of the info by hand: nothing here is the code that is tested. */
const byNode = (ikm: Uint8Array, salt: Uint8Array | string, info: Uint8Array | string): Uint8Array => new Uint8Array(hkdfSync('sha256', ikm, salt, info, 32));
const infoOf = (...parts: string[]): Buffer => Buffer.concat(parts.flatMap((p) => { const n = Buffer.alloc(4); n.writeUInt32BE(Buffer.byteLength(p)); return [n, Buffer.from(p)]; }));

test('the constants are the addresses of names that are used for nothing else', () => {
  assert.deepEqual(Object.keys(PERSON_KEY), ['verustest', 'verus']);
  for (const [network, owner, parent] of [['verustest', 'agentplatform', 'vrsctest'], ['verus', 'junction41', 'vrsc']] as const) {
    const k = PERSON_KEY[network];
    assert.equal(k.name, `${owner}.${parent}::hires.personkey`);
    assert.equal(k.derivationId, getDataKey(k.name).id);
    assert.equal(k.hangsOn, toIAddress(`${owner}.${parent}@`));
    assert.notEqual(k.derivationId, k.hangsOn);
    assert.ok(Object.isFrozen(k));
  }
  assert.ok(Object.isFrozen(PERSON_KEY));
});

test('the number is the month of the line, in UTC, and changes with its first second', () => {
  const at = (iso: string): number => personKeyNumber(Date.parse(iso) / 1000);
  assert.equal(at('2026-01-01T00:00:00Z'), 0);
  assert.equal(at('2026-01-31T23:59:59Z'), 0);
  assert.equal(at('2026-02-01T00:00:00Z'), 1);
  assert.equal(at('2026-12-31T23:59:59Z'), 11);
  assert.equal(at('2027-01-01T00:00:00Z'), 12);
  assert.equal(at('2028-02-29T23:59:59Z'), 25);
  assert.equal(at('2028-03-01T00:00:00Z'), 26);
  for (const ts of [Date.parse('2025-12-31T23:59:59Z') / 1000, 0, -1, 1.5, NaN, Infinity, '1798000000', null, undefined, 1798000000000]) {
    assert.throws(() => personKeyNumber(ts as number), refused('ts'), String(ts));
  }
});

test('the number doesn\'t depend on where the computer is', () => {
  const was = process.env.TZ;
  try {
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
      process.env.TZ = zone;
      assert.equal(personKeyNumber(Date.parse('2027-01-01T00:00:00Z') / 1000), 12, zone);
      assert.equal(personKeyNumber(Date.parse('2026-12-31T23:59:59Z') / 1000), 11, zone);
    }
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

const FROM = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const TO = 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR';
const NONCE = '5a'.repeat(32);
const ivk = bytes('07'.repeat(32));

test('the secrets are what is written down, made here a second time by hand', async () => {
  const root = byNode(ivk, 'j41/person-key/v1', '');
  assert.equal(hex(rootKey(ivk)), hex(root));
  const secrets = await hireSecrets(deriveFromIvk(ivk), { from: FROM, to: TO, hireNonce: NONCE });
  assert.deepEqual(Object.keys(secrets), ['kHire', 'jobSecret', 'signSecret']);
  for (const [name, secret] of Object.entries(secrets)) {
    assert.equal(hex(secret), hex(byNode(root, bytes(NONCE), infoOf('j41/hire-secrets/v1', 'buyer', FROM, TO, name))), name);
  }
  assert.equal(new Set(Object.values(secrets).map(hex)).size, 3);
});

test('a key that the browser keeps and can\'t hand out gives the same', async () => {
  const key = await subtle.importKey('raw', rootKey(ivk), 'HKDF', false, ['deriveBits']);
  const [a, b] = await Promise.all([deriveWith(subtle, key), deriveFromIvk(ivk)].map((derive: Derive) => hireSecrets(derive, { from: FROM, to: TO, hireNonce: NONCE })));
  assert.deepEqual(a, b);
  await assert.rejects(subtle.exportKey('raw', key));
});

test('another nonce, buyer, seller or wallet gives other secrets, all three', async () => {
  const usual = { from: FROM, to: TO, hireNonce: NONCE };
  const all = await Promise.all([
    hireSecrets(deriveFromIvk(ivk), usual),
    hireSecrets(deriveFromIvk(ivk), { ...usual, hireNonce: `${NONCE.slice(0, 63)}b` }),
    hireSecrets(deriveFromIvk(ivk), { ...usual, from: TO, to: FROM }),
    hireSecrets(deriveFromIvk(ivk), { ...usual, to: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' }),
    hireSecrets(deriveFromIvk(ivk), { ...usual, from: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' }),
    hireSecrets(deriveFromIvk(bytes('08'.repeat(32))), usual),
  ]);
  assert.equal(new Set(all.flatMap((s) => Object.values(s).map(hex))).size, all.length * 3);
});

test('what isn\'t whole is refused', async () => {
  const usual = { from: FROM, to: TO, hireNonce: NONCE };
  await assert.rejects(hireSecrets(deriveFromIvk(ivk), { ...usual, hireNonce: NONCE.toUpperCase() }), refused('hireNonce'));
  await assert.rejects(hireSecrets(deriveFromIvk(ivk), { ...usual, from: 'somebody@' }), refused('From'));
  await assert.rejects(hireSecrets(deriveFromIvk(ivk), { ...usual, to: '' }), refused('To'));
  let n = 0;
  await assert.rejects(hireSecrets(async () => new Uint8Array(31).fill(n++), usual), refused('derive'));
  await assert.rejects(hireSecrets(async () => String(n++) as unknown as Uint8Array, usual), refused('derive'));
  // Somebody who hands back the same bytes for everything would give the seller the buyer's signing key.
  await assert.rejects(hireSecrets(async () => new Uint8Array(32).fill(1), usual), refused('derive'));
  assert.throws(() => rootKey(new Uint8Array(31)), refused('ivk'));
  assert.throws(() => rootKey(new Uint8Array(32)), refused('ivk'));
});

test('rules/person-key.json: numbers, constants and secrets for other programs', async () => {
  for (const [network, { name, derivationId, hangsOn }] of Object.entries(PERSON_KEY)) assert.deepEqual(vectors.networks[network], { name, derivationId, hangsOn });
  assert.ok(vectors.numbers.length >= 8);
  for (const { ts, utc, number } of vectors.numbers) {
    assert.equal(Date.parse(utc) / 1000, ts);
    assert.equal(personKeyNumber(ts), number);
    const day = new Date(ts * 1000);
    assert.equal(number, (day.getUTCFullYear() - 2026) * 12 + day.getUTCMonth());
  }
  // Of each month that is named, the last second and the first one of the next.
  for (const end of vectors.numbers.filter((n: any) => n.utc.endsWith('T23:59:59Z'))) assert.ok(vectors.numbers.some((n: any) => n.ts === end.ts + 1 && n.number === end.number + 1), end.utc);
  assert.ok(vectors.secrets.length >= 3);
  for (const v of vectors.secrets) {
    const root = byNode(bytes(v.ivk), vectors.root.salt, '');
    assert.equal(hex(root), v.root);
    for (const [name, want] of Object.entries(v.gives)) assert.equal(hex(byNode(root, bytes(v.hireNonce), infoOf(vectors.info.version, 'buyer', v.from, v.to, name))), want, name);
    const made = await hireSecrets(deriveFromIvk(bytes(v.ivk)), v);
    assert.deepEqual(Object.fromEntries(Object.entries(made).map(([name, b]) => [name, hex(b)])), v.gives);
  }
});

test('the package gives them', () => {
  for (const name of ['PERSON_KEY', 'personKeyNumber', 'deriveFromIvk', 'deriveWith', 'hireSecrets']) assert.ok((sdk as any)[name], name);
  assert.equal((sdk as any).rootKey, undefined, 'the root itself is asked for nowhere');
});
