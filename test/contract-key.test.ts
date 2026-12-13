// Stage 1C Task 6: K_contract and key confirmation (stage map §3.1). Both sides derive the same key from K_grant
// (the buyer's, in the intake wrap) and s (the seller's, in the accept wrap), bound to the contract nonce and Ref.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { deriveContractKey, keyConfirm } from '../src/contracts/keys';
import { lp } from '../src/crypto/seal-v2/primitives';

const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const NONCE = 'ab'.repeat(32);
const REF = 'cd'.repeat(32);

test('K_contract = HKDF-SHA256(salt "j41/v2/contract", K_grant ‖ s, lp(contractNonce, Ref))', () => {
  const kGrant = new Uint8Array(randomBytes(32));
  const s = new Uint8Array(randomBytes(32));
  const k = deriveContractKey({ kGrant, s, contractNonce: NONCE, ref: REF });
  const ikm = new Uint8Array([...kGrant, ...s]);
  const expected = hkdf(sha256, ikm, new TextEncoder().encode('j41/v2/contract'), lp(new TextEncoder().encode(NONCE), new TextEncoder().encode(REF)), 32);
  assert.equal(hex(k), hex(expected));
  assert.notEqual(hex(deriveContractKey({ kGrant, s, contractNonce: NONCE, ref: 'ef'.repeat(32) })), hex(k));
  assert.notEqual(hex(deriveContractKey({ kGrant: s, s: kGrant, contractNonce: NONCE, ref: REF })), hex(k));
});

test('it refuses a key part that is not 32 bytes, or a nonce or Ref that is not 64 hex', () => {
  const k32 = new Uint8Array(32);
  assert.throws(() => deriveContractKey({ kGrant: new Uint8Array(31), s: k32, contractNonce: NONCE, ref: REF }));
  assert.throws(() => deriveContractKey({ kGrant: k32, s: new Uint8Array(33), contractNonce: NONCE, ref: REF }));
  assert.throws(() => deriveContractKey({ kGrant: k32, s: k32, contractNonce: 'AB'.repeat(32), ref: REF }));
  assert.throws(() => deriveContractKey({ kGrant: k32, s: k32, contractNonce: NONCE, ref: 'cd'.repeat(31) }));
});

test('keyConfirm = HMAC-SHA256(K_contract, "j41/v2/confirm" ‖ contractNonce ‖ role), per role', () => {
  const k = new Uint8Array(randomBytes(32));
  const want = createHmac('sha256', Buffer.from(k)).update(Buffer.concat([Buffer.from('j41/v2/confirm'), Buffer.from(NONCE), Buffer.from('buyer')])).digest('hex');
  assert.equal(hex(keyConfirm(k, NONCE, 'buyer')), want);
  assert.notEqual(hex(keyConfirm(k, NONCE, 'seller')), want);
  assert.throws(() => keyConfirm(k, NONCE, 'other' as any));
});
