import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { generateSealKeys, iAddressHash, computeKeyId, isValidEncapsulationKey, SUITE } from '../src/crypto/seal-v2/keys';
import { SealError } from '../src/crypto/seal-v2/errors';

const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const code = (e: unknown) => (e instanceof SealError ? e.code : undefined);
const vectors = (f: string) => JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors', f), 'utf8'));

const A = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const B = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const SECRET = new Uint8Array(32).fill(7);

test('noble ML-KEM-768 matches every FIPS 203 vector', () => {
  const v = vectors('fips203-mlkem768.json');
  assert.equal(v.keyGen.length, 25);
  for (const t of v.keyGen) {
    const kp = ml_kem768.keygen(new Uint8Array([...hex(t.d), ...hex(t.z)]));
    assert.equal(toHex(kp.publicKey), t.ek.toLowerCase(), `keyGen ${t.tcId} ek`);
    assert.equal(toHex(kp.secretKey), t.dk.toLowerCase(), `keyGen ${t.tcId} dk`);
  }
  assert.equal(v.encapsulation.length, 25);
  for (const t of v.encapsulation) {
    const r = ml_kem768.encapsulate(hex(t.ek), hex(t.m));
    assert.equal(toHex(r.cipherText), t.c.toLowerCase(), `encap ${t.tcId} c`);
    assert.equal(toHex(r.sharedSecret), t.k.toLowerCase(), `encap ${t.tcId} k`);
  }
  assert.equal(v.decapsulation.length, 10);
  for (const t of v.decapsulation) {
    assert.equal(toHex(ml_kem768.decapsulate(hex(t.c), hex(t.dk))), t.k.toLowerCase(), `decap ${t.tcId}`);
  }
});

test('isValidEncapsulationKey matches every FIPS 203 encapsulation-key check vector (noble 0.4.1 skips this check)', () => {
  const v = vectors('fips203-mlkem768.json');
  assert.equal(v.encapsulationKeyCheck.length, 10);
  assert.ok(v.encapsulationKeyCheck.some((t: any) => !t.testPassed));
  for (const t of v.encapsulationKeyCheck) {
    assert.equal(isValidEncapsulationKey(hex(t.ek)), t.testPassed, `ek check ${t.tcId}`);
  }
  for (const t of v.keyGen) assert.equal(isValidEncapsulationKey(hex(t.ek)), true, `keyGen ${t.tcId}`);
  assert.equal(isValidEncapsulationKey(new Uint8Array(1183)), false);
});

test('noble matches miketout/ml-kem byte for byte on all 10 cases', () => {
  const v = vectors('miketout-mlkem768.json');
  assert.equal(v.cases.length, 10);
  for (const t of v.cases) {
    const kp = ml_kem768.keygen(new Uint8Array([...hex(t.d), ...hex(t.z)]));
    assert.equal(toHex(kp.publicKey), t.ek, `case ${t.i} ek`);
    assert.equal(toHex(kp.secretKey), t.dk, `case ${t.i} dk`);
    const r = ml_kem768.encapsulate(kp.publicKey, hex(t.m));
    assert.equal(toHex(r.cipherText), t.c, `case ${t.i} c`);
    assert.equal(toHex(r.sharedSecret), t.k, `case ${t.i} k`);
  }
});

test('generateSealKeys is deterministic for one secret and differs for another', async () => {
  const scope = { fromIAddr: A, toIAddr: B, index: 0 };
  const k1 = await generateSealKeys(SECRET, scope);
  const k2 = await generateSealKeys(SECRET, scope);
  const k3 = await generateSealKeys(new Uint8Array(32).fill(8), scope);
  assert.equal(k1.pub.suite, SUITE);
  assert.equal(k1.pub.verusAddress.length, 43);
  assert.equal(k1.pub.ek.length, 1184);
  assert.equal(k1.dk.length, 2400);
  assert.equal(k1.ivk.length, 32);
  assert.deepEqual(k1.pub, k2.pub);
  assert.deepEqual(k1.dk, k2.dk);
  assert.notDeepEqual(k1.pub.verusAddress, k3.pub.verusAddress);
  assert.notDeepEqual(k1.pub.ek, k3.pub.ek);
  assert.deepEqual(k1.pub.keyId, computeKeyId(k1.pub.verusAddress, k1.pub.ek));
  assert.equal(k1.pub.keyId.length, 32);
});

test('both halves change with the scope: direction and index', async () => {
  const ab = await generateSealKeys(SECRET, { fromIAddr: A, toIAddr: B, index: 0 });
  const ba = await generateSealKeys(SECRET, { fromIAddr: B, toIAddr: A, index: 0 });
  const ab1 = await generateSealKeys(SECRET, { fromIAddr: A, toIAddr: B, index: 1 });
  for (const other of [ba, ab1]) {
    assert.notDeepEqual(ab.pub.verusAddress, other.pub.verusAddress);
    assert.notDeepEqual(ab.pub.ek, other.pub.ek);
    assert.notDeepEqual(ab.pub.keyId, other.pub.keyId);
  }
});

test('the i-addresses are decoded to 20-byte hashes; a malformed i-address throws SEAL_SCOPE', async () => {
  const h = iAddressHash(A);
  assert.equal(h.length, 20);
  for (const bad of ['', 'not-an-address', A.slice(0, -1) + (A.endsWith('W') ? 'X' : 'W'), 'RLpHgVKiQ3PkT1CNe6p9Q9P8D7RcHDcBGV', 'agentplatform@']) {
    assert.throws(() => iAddressHash(bad), (e) => code(e) === 'SEAL_SCOPE', `input ${bad}`);
    await assert.rejects(generateSealKeys(SECRET, { fromIAddr: bad, toIAddr: B, index: 0 }), (e) => code(e) === 'SEAL_SCOPE');
  }
  await assert.rejects(generateSealKeys(new Uint8Array(31), { fromIAddr: A, toIAddr: B, index: 0 }), (e) => code(e) === 'SEAL_SEED');
});
