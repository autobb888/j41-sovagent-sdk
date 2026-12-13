// Stage 1C Task 4: an offline `signdata` signer (the dispatcher holds a WIF, not a daemon wallet), producing the
// CIdentitySignature v2 blob verusd's `signdata` produces: verifySigndataOffline and the daemon's verifysignature
// accept it (the daemon check is in the backend repo's docs/stage1c-preflight.md, captured on testnet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeypair } from '../src/identity/keypair';
import { signDatahashOffline, verifySigndataOffline } from '../src/identity/witness-verify';

const ID = 'iG711VyeYrRLBWoH88yMQuB6XFrB6TY2Km';
const OTHER_ID = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const hash = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

test('a signature made offline verifies offline at its height, for its identity and datahash only', () => {
  const k = generateKeypair('verustest');
  const d = hash('J41-KEY-V2 test');
  const sig = signDatahashOffline({ wif: k.wif, signerIAddress: ID, datahashHex: d, blockHeight: 1359445, network: 'verustest' });
  assert.match(sig, /^Ag/);
  const base = { signature: sig, signerIAddress: ID, primaryAddresses: [k.address], minimumSignatures: 1, network: 'verustest' as const };
  assert.deepEqual(verifySigndataOffline({ ...base, datahashHex: d, signatureHeight: 1359445 }), { verified: true });
  assert.equal(verifySigndataOffline({ ...base, datahashHex: hash('other') }).verified, false);
  assert.equal(verifySigndataOffline({ ...base, datahashHex: d, signatureHeight: 1359446 }).reason, 'height_mismatch');
  assert.equal(verifySigndataOffline({ ...base, datahashHex: d, signerIAddress: OTHER_ID }).verified, false);
  assert.equal(verifySigndataOffline({ ...base, datahashHex: d, primaryAddresses: [generateKeypair('verustest').address] }).verified, false);
});

test('it refuses a malformed datahash, height or network rather than signing something else', () => {
  const k = generateKeypair('verustest');
  const ok = { wif: k.wif, signerIAddress: ID, datahashHex: hash('x'), blockHeight: 1, network: 'verustest' as const };
  assert.throws(() => signDatahashOffline({ ...ok, datahashHex: 'AB'.repeat(32) }), /datahash/);
  assert.throws(() => signDatahashOffline({ ...ok, datahashHex: 'ab'.repeat(31) }), /datahash/);
  assert.throws(() => signDatahashOffline({ ...ok, blockHeight: -1 }), /height/);
  assert.throws(() => signDatahashOffline({ ...ok, blockHeight: 1.5 }), /height/);
  assert.throws(() => signDatahashOffline({ ...ok, network: 'nope' as any }), /network/);
});
