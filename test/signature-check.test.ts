/** The check of a VerusID's signature without a node, and the reading of addresses: the same answers as the libraries that only run in Node. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import bs58check from 'bs58check';
import { secp256k1 } from '@noble/curves/secp256k1';
import * as utxolib from '@bitgo/utxo-lib';
import { decodeBase58check, encodeBase58check } from '../src/crypto/base58check';
import { signDatahashOffline } from '../src/identity/witness-verify';
import { verifyIdentityMessageOffline, verifySigndataOffline } from '../src/identity/signature-check';

const net = (utxolib as any).networks.verustest;
const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const WHO = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const pair = () => (utxolib as any).ECPair.fromWIF((utxolib as any).ECPair.makeRandom({ network: net }).toWIF(), net);

/** What @bitgo/utxo-lib says of a signature: the check as it was before it could run in a browser. */
function byUtxo(version: 1 | 2, signature: string, primaryAddresses: string[], minimum: number, what: { message: string } | { hash: Buffer }): boolean {
  const log = console.log;
  console.log = () => {};
  try {
    const blob = new (utxolib as any).IdentitySignature(net);
    blob.fromBuffer(Buffer.from(signature, 'base64'), 0, CHAIN, WHO);
    if (blob.version !== version || !blob.signatures.length) return false;
    const by = primaryAddresses.filter((a) => (('message' in what ? blob.verifyMessageOffline(what.message, a) : blob.verifyHashOffline(what.hash, a)) as boolean[]).some(Boolean));
    return new Set(by).size >= minimum;
  } catch {
    return false;
  } finally {
    console.log = log;
  }
}

test('addresses are read and written as bs58check does it, and what it refuses is refused', () => {
  for (let i = 0; i < 200; i++) {
    const raw = randomBytes(i % 40 === 0 ? 1 : 21);
    if (i % 5 === 0) raw[0] = 0;
    const text = bs58check.encode(raw);
    assert.equal(encodeBase58check(new Uint8Array(raw)), text);
    assert.deepEqual(Buffer.from(decodeBase58check(text)), raw);
    const at = i % text.length;
    const other = text.slice(0, at) + (text[at] === 'z' ? 'y' : 'z') + text.slice(at + 1);
    assert.throws(() => bs58check.decode(other));
    assert.throws(() => decodeBase58check(other), other);
  }
  for (const bad of ['', '1', '0OIl', 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkj', 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW ', 'é'.repeat(34), 'z'.repeat(1_000_000)]) assert.throws(() => decodeBase58check(bad), bad.slice(0, 40));
  assert.throws(() => decodeBase58check(null as any));
});

test('signdata and signmessage of a VerusID: the same answer as @bitgo/utxo-lib, for good ones and for each byte that is changed', () => {
  const keys = [pair(), pair(), pair()];
  const addresses = keys.map((k) => k.getAddress());
  const hash = randomBytes(32);
  const data = (who: any[], height: number): string => {
    const blobs = who.map((k) => Buffer.from(signDatahashOffline({ wif: k.toWIF(), signerIAddress: WHO, datahashHex: hash.toString('hex'), blockHeight: height, network: 'verustest' }), 'base64'));
    return Buffer.concat([blobs[0].subarray(0, 6), Buffer.of(blobs.length), ...blobs.map((b) => b.subarray(7))]).toString('base64');
  };
  const message = (who: any[], text: string, height: number): string => {
    const blobs = who.map((k): Buffer => {
      const blob = new (utxolib as any).IdentitySignature(net, 1, 5, height, [], CHAIN, WHO);
      blob.signMessageOffline(text, k);
      return blob.toBuffer();
    });
    return Buffer.concat([blobs[0].subarray(0, 5), Buffer.of(blobs.length), ...blobs.map((b) => b.subarray(6))]).toString('base64');
  };
  const says = (signature: string, primaryAddresses: string[], minimumSignatures: number) => verifySigndataOffline({ datahashHex: hash.toString('hex'), signature, signerIAddress: WHO, primaryAddresses, minimumSignatures, network: 'verustest' });
  const saysOf = (text: string, signature: string, primaryAddresses: string[], minimumSignatures: number) => verifyIdentityMessageOffline({ message: text, signature, signerIAddress: WHO, primaryAddresses, minimumSignatures, network: 'verustest' });

  assert.deepEqual(says(data([keys[0]], 7), addresses, 1), { verified: true });
  assert.deepEqual(says(data([keys[0], keys[1]], 0xfffffff0), addresses, 2), { verified: true });
  assert.deepEqual(says(data([keys[0], keys[0]], 7), addresses, 2), { verified: false, reason: 'insufficient_signatures: 1/2' }, 'one key twice is one key');
  assert.deepEqual(says(data([keys[2]], 7), addresses.slice(0, 2), 1), { verified: false, reason: 'insufficient_signatures: 0/1' });
  assert.equal(says(data([keys[0]], 7), addresses, 1.5 as number).verified, false);
  for (const text of ['x', 'J41-JOB|v:3|From:…', 'a'.repeat(252), 'a'.repeat(253), 'ü'.repeat(40_000), '']) {
    const signature = message([keys[1]], text, 1_234_567);
    assert.deepEqual(saysOf(text, signature, addresses, 1), { verified: true }, `${text.length}`);
    assert.equal(byUtxo(1, signature, addresses, 1, { message: text }), true);
    assert.equal(saysOf(`${text} `, signature, addresses, 1).verified, false);
  }

  // Every byte of a signature changed: never a yes where the other one says no, and the other way round.
  for (const [version, signature] of [[2, data([keys[0], keys[1]], 77)], [1, message([keys[0], keys[1]], 'a text', 77)]] as const) {
    const blob = Buffer.from(signature, 'base64');
    let yes = 0;
    for (let at = 0; at < blob.length; at++) {
      const by = [1, 4, 0x80][at % 3];
      const minimum = 1 + (Math.floor(at / 3) % 2);
      const other = Buffer.from(blob);
      other[at] ^= by;
      const text = other.toString('base64');
      const mine = version === 2 ? says(text, addresses.slice(0, 2), minimum).verified : saysOf('a text', text, addresses.slice(0, 2), minimum).verified;
      const signed = boundTo(other.readUInt32LE(version === 2 ? 2 : 1), hash);
      assert.equal(mine, byUtxo(version, text, addresses.slice(0, 2), minimum, version === 2 ? { hash: signed } : { message: 'a text' }), `version ${version}, byte ${at} ^ ${by}, ${minimum}`);
      if (mine) yes++;
    }
    assert.ok(yes > 20, 'where one of the two still stands, one is enough');
    for (const cut of [0, 1, 5, 6, 7, 8, 72, 73, blob.length - 1]) assert.equal((version === 2 ? says : (s: string, a: string[], n: number) => saysOf('a text', s, a, n))(blob.subarray(0, cut).toString('base64'), addresses, 2).verified, false, `cut at ${cut}`);
  }
});

/** The bytes that a signdata signature is made over, written down by hand. */
function boundTo(height: number, hash: Buffer): Buffer {
  const h = Buffer.alloc(4);
  h.writeUInt32LE(height);
  const id = (a: string): Buffer => bs58check.decode(a).subarray(1);
  return createHash('sha256').update(id(CHAIN)).update(h).update(id(WHO)).update(Buffer.concat([Buffer.of(19), Buffer.from('Verus signed data:\n')])).update(hash).digest();
}

test('the other half of S is the same signature, as for the library and the node', () => {
  const key = pair();
  const hash = randomBytes(32);
  const blob = Buffer.from(signDatahashOffline({ wif: key.toWIF(), signerIAddress: WHO, datahashHex: hash.toString('hex'), blockHeight: 5, network: 'verustest' }), 'base64');
  const says = () => verifySigndataOffline({ datahashHex: hash.toString('hex'), signature: blob.toString('base64'), signerIAddress: WHO, primaryAddresses: [key.getAddress()], minimumSignatures: 1, network: 'verustest' }).verified;
  assert.equal(says(), true);
  // The first byte names which of up to four keys it was. The two upper ones exist for almost no signature.
  blob[8] ^= 2;
  assert.equal(says(), byUtxo(2, blob.toString('base64'), [key.getAddress()], 1, { hash: boundTo(5, hash) }));
  blob[8] ^= 2;
  // And no first byte above those that say it.
  blob[8] += 8;
  assert.equal(says(), false);
  assert.equal(byUtxo(2, blob.toString('base64'), [key.getAddress()], 1, { hash: boundTo(5, hash) }), false);
  blob[8] -= 8;
  const s = BigInt(`0x${blob.subarray(-32).toString('hex')}`);
  Buffer.from((secp256k1.CURVE.n - s).toString(16).padStart(64, '0'), 'hex').copy(blob, blob.length - 32);
  blob[8] = 27 + 4 + (((blob[8] - 27) & 3) ^ 1);
  const signature = blob.toString('base64');
  const mine = verifySigndataOffline({ datahashHex: hash.toString('hex'), signature, signerIAddress: WHO, primaryAddresses: [key.getAddress()], minimumSignatures: 1, network: 'verustest' }).verified;
  assert.equal(mine, byUtxo(2, signature, [key.getAddress()], 1, { hash: boundTo(5, hash) }));
});

test('a signature for the other network, another block or another VerusID isn\'t one', () => {
  const key = pair();
  const datahashHex = randomBytes(32).toString('hex');
  const signature = signDatahashOffline({ wif: key.toWIF(), signerIAddress: WHO, datahashHex, blockHeight: 5, network: 'verustest' });
  const usual = { datahashHex, signature, signerIAddress: WHO, primaryAddresses: [key.getAddress()], minimumSignatures: 1, network: 'verustest' as const };
  assert.deepEqual(verifySigndataOffline({ ...usual, signatureHeight: 5 }), { verified: true });
  assert.deepEqual(verifySigndataOffline({ ...usual, signatureHeight: 6 }), { verified: false, reason: 'height_mismatch' });
  assert.equal(verifySigndataOffline({ ...usual, network: 'verus' }).verified, false);
  assert.deepEqual(verifySigndataOffline({ ...usual, network: 'other' as any }), { verified: false, reason: 'unknown_network' });
  assert.equal(verifySigndataOffline({ ...usual, signerIAddress: CHAIN }).verified, false);
  assert.deepEqual(verifySigndataOffline({ ...usual, primaryAddresses: [] }), { verified: false, reason: 'no_signer_addresses' });
  assert.deepEqual(verifySigndataOffline({ ...usual, datahashHex: datahashHex.toUpperCase() }), { verified: false, reason: 'malformed_datahash' });
  const without = Buffer.from(signature, 'base64').subarray(0, 7);
  without[6] = 0;
  assert.deepEqual(verifySigndataOffline({ ...usual, signature: without.toString('base64') }), { verified: false, reason: 'no_signatures' });
  // The key as an i-address isn't one of its primary addresses.
  const hash = bs58check.decode(key.getAddress());
  hash[0] = 102;
  assert.equal(verifySigndataOffline({ ...usual, primaryAddresses: [bs58check.encode(hash)] }).verified, false);
  for (const bad of ['', '!', `${signature}=`, `dp1:${signature}`, null, 5]) assert.equal(verifySigndataOffline({ ...usual, signature: bad as any }).verified, false, String(bad));
  assert.deepEqual(verifyIdentityMessageOffline({ ...usual, message: 'x' }), { verified: false, reason: 'unsupported_signature_version' });
});
