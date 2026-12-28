/** The key of a person for their hires on the website: its number, its constants, and the three secrets of a hire that come out of it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, hkdfSync, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { jubjub, jubjub_findGroupHash } from '@noble/curves/misc.js';
import { blake2b, blake2s } from '@noble/hashes/blake2.js';
import { getDataKey, toIAddress } from 'verus-typescript-primitives';
import { decodeBase58check } from '../../src/crypto/base58check';
import { PERSON_KEY, personKeyNumber, personKeyPlace } from '../../src/sealed-hire/format/person-key';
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
    const [k, ...later] = PERSON_KEY[network];
    assert.equal(k.from, 0);
    assert.deepEqual(later, [], 'an entry for later months is added behind this one, and this one stays');
    assert.equal(k.name, `${owner}.${parent}::hires.personkey`);
    assert.equal(k.derivationId, getDataKey(k.name).id);
    assert.equal(k.hangsOn, toIAddress(`${owner}.${parent}@`));
    assert.notEqual(k.derivationId, k.hangsOn);
    assert.ok(Object.isFrozen(k) && Object.isFrozen(PERSON_KEY[network]));
  }
  assert.ok(Object.isFrozen(PERSON_KEY));
});

test('today\'s constants stay for the keys of these months, byte for byte', () => {
  for (const number of [0, 11, 300]) {
    assert.deepEqual(personKeyPlace('verustest', number), { from: 0, name: 'agentplatform.vrsctest::hires.personkey', derivationId: 'i9ABvNLjUMtQEH3cnAXiTq1xXaPkccJEkz', hangsOn: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW' });
    assert.deepEqual(personKeyPlace('verus', number), { from: 0, name: 'junction41.vrsc::hires.personkey', derivationId: 'iLtrfFDTXQxQKKtfWMmPjxWizZJjezrGmM', hangsOn: 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR' });
  }
});

test('a new identity or name counts from its month on, and the months before keep theirs', () => {
  const [first] = PERSON_KEY.verustest;
  const all = { ...PERSON_KEY, verustest: [first, { ...first, from: 14, hangsOn: FROM }, { ...first, from: 20, hangsOn: TO }] };
  const on = (number: number): string => personKeyPlace('verustest', number, all).hangsOn;
  assert.deepEqual([0, 13, 14, 19, 20, 500].map(on), [first.hangsOn, first.hangsOn, FROM, FROM, TO, TO]);
  for (const number of [-1, 1.5, NaN, '3', undefined]) assert.throws(() => personKeyPlace('verustest', number as number), refused('number'), String(number));
  for (const network of ['other', 'toString', undefined]) assert.throws(() => personKeyPlace(network as 'verus', 1), refused('network'), String(network));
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
  assert.deepEqual(vectors.networks, PERSON_KEY);
  assert.match(vectors.info.without, /Price, coin and the address to pay/);
  assert.match(vectors.place, /stay able to sign as long as a hire of that month is open/);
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

/** ZIP 32 for Sapling by hand, only with hashes and the curve: what Verus' library makes is held against this. */
function saplingKey(seed: Uint8Array, index: number): { spendingKey: Buffer; ivk: Buffer } {
  const { Fn } = jubjub.Point;
  const hash = (personalization: string, dkLen: number, ...parts: Uint8Array[]): Buffer => Buffer.from(blake2b(Buffer.concat(parts), { dkLen, personalization: Buffer.from(personalization) }));
  const prf = (...parts: Uint8Array[]): Buffer => hash('Zcash_ExpandSeed', 64, ...parts);
  const number = (b: Uint8Array): bigint => BigInt(`0x${hex(Buffer.from(b).reverse())}`);
  const le = (n: bigint): Buffer => Buffer.from(n.toString(16).padStart(64, '0'), 'hex').reverse();
  const point = (name: string) => jubjub_findGroupHash(new Uint8Array(), Buffer.from(name));
  const publicOf = (k: { ask: bigint; nsk: bigint }): Buffer => Buffer.concat([point('Zcash_G_').multiply(k.ask).toBytes(), point('Zcash_H_').multiply(k.nsk).toBytes()]);
  const first = hash('ZcashIP32Sapling', 64, seed);
  const sk = first.subarray(0, 32);
  let k = { ask: number(prf(sk, Buffer.of(0))) % Fn.ORDER, nsk: number(prf(sk, Buffer.of(1))) % Fn.ORDER, ovk: prf(sk, Buffer.of(2)).subarray(0, 32), dk: prf(sk, Buffer.of(16)).subarray(0, 32), chain: first.subarray(32) };
  let head = Buffer.alloc(0);
  [32, 133, index].forEach((n, depth) => {
    const child = Buffer.alloc(4);
    child.writeUInt32LE((n | 0x80000000) >>> 0);
    head = Buffer.concat([Buffer.of(depth + 1), hash('ZcashSaplingFVFP', 32, publicOf(k), k.ovk).subarray(0, 4), child]);
    const next = prf(k.chain, Buffer.of(0x11), le(k.ask), le(k.nsk), k.ovk, k.dk, child);
    const left = next.subarray(0, 32);
    k = {
      ask: (k.ask + number(prf(left, Buffer.of(0x13)))) % Fn.ORDER, nsk: (k.nsk + number(prf(left, Buffer.of(0x14)))) % Fn.ORDER,
      ovk: prf(left, Buffer.of(0x15), k.ovk).subarray(0, 32), dk: prf(left, Buffer.of(0x16), k.dk).subarray(0, 32), chain: next.subarray(32),
    };
  });
  const ivk = Buffer.from(blake2s(publicOf(k), { dkLen: 32, personalization: Buffer.from('Zcashivk') }));
  ivk[31] &= 7;
  return { spendingKey: Buffer.concat([head, k.chain, le(k.ask), le(k.nsk), k.ovk, k.dk]), ivk };
}

test('rules/person-key.json: what a wallet makes of a request, both steps, made here a second time by hand', () => {
  const { rule, from, tried, examples } = vectors.wallet;
  assert.ok(rule.length > 1 && tried);
  assert.match(from.rule, /verus-typescript-primitives, commit d5e3068021cfa83e3aae489403f4d63aad0c1a6c/);
  assert.match(from.keys, /zsupportextension, commit 6ccbb85f382ad4ddc1d632e94a973c6947ab8185/);
  const id = (address: string): Uint8Array => decodeBase58check(address).slice(1);
  const seedOf = (key: Uint8Array, one: string, other: string): Buffer => createHash('sha256').update(key).update(id(one)).update(id(other)).digest();
  assert.deepEqual(examples.map((v: any) => [v.network, v.number]), [['verustest', 11], ['verustest', 12], ['verus', 11]]);
  for (const v of examples) {
    const { hangsOn, derivationId } = personKeyPlace(v.network, v.number);
    assert.deepEqual([v.hangsOn, v.derivationId], [hangsOn, derivationId]);
    const own = saplingKey(bytes(v.seed), 0);
    const one = saplingKey(seedOf(own.spendingKey, v.person, hangsOn), v.number);
    assert.equal(hex(one.spendingKey), v.first);
    const two = saplingKey(seedOf(one.spendingKey, v.person, derivationId), 0);
    assert.equal(hex(two.ivk), v.ivk);
    assert.equal(hex(rootKey(bytes(v.ivk))), v.root);
    assert.notEqual(hex(one.ivk), v.ivk, 'one step alone gives another key');
  }
  assert.equal(new Set(examples.map((v: any) => v.ivk)).size, examples.length);
});

test('the package gives them', () => {
  for (const name of ['PERSON_KEY', 'personKeyNumber', 'personKeyPlace', 'deriveFromIvk', 'deriveWith', 'hireSecrets']) assert.ok((sdk as any)[name], name);
  assert.equal((sdk as any).rootKey, undefined, 'the root itself is asked for nowhere');
});
