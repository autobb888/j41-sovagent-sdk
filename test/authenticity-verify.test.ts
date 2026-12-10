/**
 * verifyAuthenticitySnapshot: LOCAL verification of an authenticity snapshot's platform signature.
 *
 *  1. Canonical bytes: the SDK rebuilds the signed object from the snapshot's fields exactly as the backend's
 *     snapshotSigningPayload (junction41 src/authenticity/sign.ts) does. Pinned against the backend's view golden
 *     (docs/authenticity-view-golden.json, sha-pinned), which carries the backend's signedPayload and datahash.
 *  2. Signature: a VerusID signdata over that datahash, checked offline with the same primitive verifyWitness uses
 *     (pinned there against a real daemon signature, test/witness-verify.test.ts). Here the signature is made by a
 *     throwaway key the stub resolver reports as the platform's, so the test exercises real crypto with no network.
 *  3. Fail closed: a signer swap, a byte flip, a wrong version, a malformed snapshot or an unreachable key lookup is
 *     never `verified: true`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
// @ts-ignore - VerusCoin fork, no bundled types
import * as utxolib from '@bitgo/utxo-lib';

import { authenticitySigningPayload, authenticityDatahash, verifyAuthenticitySnapshot } from '../src/authenticity/verify.js';
import { generateKeypair } from '../src/identity/keypair.js';

const here = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(readFileSync(join(here, 'fixtures', 'authenticity-view-golden.json'), 'utf8'));
const SELLER = golden.public.data.seller;
const BUYER = golden.public.data.buyer;

// A real i-address (agentplatform.VRSCTEST@, from the job-witness golden) stands in for the platform identity.
const PLATFORM_I = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const OTHER_I = 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL';
const TESTNET_CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const MAINNET_CHAIN = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';
const HEIGHT = 1_234_567;

// ── an independent signdata signer for the test (not the SDK's code) ──────────
const { fromBase58Check } = createRequire(import.meta.url)('@bitgo/utxo-lib/dist/src/address');
function boundHash(identity: string, height: number, datahashHex: string, chain = TESTNET_CHAIN): Buffer {
  const h = Buffer.alloc(4); h.writeUInt32LE(height, 0);
  const prefix = Buffer.from('Verus signed data:\n', 'utf8');
  return createHash('sha256')
    .update(Buffer.from(fromBase58Check(chain).hash))
    .update(h)
    .update(Buffer.from(fromBase58Check(identity).hash))
    .update(Buffer.concat([Buffer.from([prefix.length]), prefix]))
    .update(Buffer.from(datahashHex, 'hex'))
    .digest();
}
function signdata(wif: string, identity: string, datahashHex: string, height = HEIGHT, version = 2, chain = TESTNET_CHAIN): string {
  const net = chain === TESTNET_CHAIN ? utxolib.networks.verustest : utxolib.networks.verus;
  const sig = new utxolib.IdentitySignature(net, version, 5, height, null, chain, identity);
  sig.signHashOffline(boundHash(identity, height, datahashHex, chain), utxolib.ECPair.fromWIF(wif, net));
  return sig.toBuffer().toString('base64');
}

const platformKey = generateKeypair('verustest');
const otherKey = generateKeypair('verustest');

/** The golden snapshot, re-signed by `key` as `signedBy` (the served shape: signature + witness + signedPayload + datahash). */
function signed(base = SELLER, opts: { key?: { wif: string }; signedBy?: string; bindAs?: string; height?: number; version?: number; chain?: string } = {}) {
  const s = JSON.parse(JSON.stringify(base));
  const datahash = authenticityDatahash(s);
  const sig = signdata((opts.key ?? platformKey).wif, opts.bindAs ?? PLATFORM_I, datahash, opts.height ?? HEIGHT, opts.version ?? 2, opts.chain);
  s.signature = sig;
  s.signedPayload = authenticitySigningPayload(s);
  s.datahash = datahash;
  s.witness = { schemaVersion: 1, signedBy: opts.signedBy ?? PLATFORM_I, signedByName: 'agentplatform@', signature: sig, signatureHeight: opts.height ?? HEIGHT, algorithm: 'verusid-signdata-sha256' };
  return s;
}

function resolver(addresses: string[] = [platformKey.address], iaddress = PLATFORM_I, minimumSignatures = 1, name: string | null = 'agentplatform.VRSCTEST@') {
  const asked: string[] = [];
  return {
    asked,
    async getIdentityKeys(id: string) { asked.push(id); return { iaddress, name: name as string, primaryAddresses: addresses, minimumSignatures }; },
  };
}
const verify = (s: unknown, r = resolver(), extra: Record<string, unknown> = {}) =>
  verifyAuthenticitySnapshot(s, r, { network: 'verustest', platformIdentity: 'agentplatform@', ...extra });

describe('authenticity canonical bytes (backend golden)', () => {
  for (const [name, snap] of [['seller', SELLER], ['buyer', BUYER]] as const) {
    it(`${name}: the SDK's signed object equals the backend's signedPayload`, () => {
      assert.deepEqual(authenticitySigningPayload(snap), snap.signedPayload);
    });
    it(`${name}: the SDK's datahash equals the backend's`, () => {
      assert.equal(authenticityDatahash(snap), snap.datahash);
    });
  }

  it('reads score and asOf in the forms a stored row has (decimal string, other ISO spellings)', () => {
    const s = { ...SELLER, score: '64.25', asOf: '2026-12-08T12:00:00Z' };
    assert.equal(authenticityDatahash(s), SELLER.datahash);
  });

  it('refuses what the backend would refuse to sign', () => {
    const bad = [
      { ...SELLER, role: 'admin' },
      { ...SELLER, tier: 'high' },
      { ...SELLER, partial: 'yes' },
      { ...SELLER, score: 101 },
      { ...SELLER, score: '1e999' },
      { ...SELLER, tier: 'new' },
      { ...SELLER, score: null, tier: 'mixed' },
      { ...SELLER, formulaVersion: '' },
      { ...SELLER, identity: '' },
      { ...SELLER, asOf: 'yesterday' },
      { ...SELLER, evidence: 'none' },
      { ...SELLER, evidence: [{ key: 'a', label: 'A', value: 1, audience: 'party' }] },
      { ...SELLER, evidence: [{ key: 'a', label: 'A', value: { n: 1 }, audience: 'public' }] },
      { ...SELLER, evidence: [{ key: 'a', label: 'A', value: 1, audience: 'public', extra: 1 }] },
      { ...SELLER, evidence: [{ key: 'a', label: 'A', value: 'paid by alice@', audience: 'public' }] },
    ];
    for (const s of bad) assert.throws(() => authenticitySigningPayload(s), TypeError, JSON.stringify(s).slice(0, 80));
  });
});

describe('verifyAuthenticitySnapshot', () => {
  it('a snapshot signed by the platform key verifies, for both roles', async () => {
    for (const base of [SELLER, BUYER]) {
      const r = resolver();
      const res = await verify(signed(base), r);
      assert.equal(res.verified, true, JSON.stringify(res));
      assert.equal(res.datahash, authenticityDatahash(base));
      assert.equal(res.signer, PLATFORM_I);
      assert.deepEqual(r.asked, [PLATFORM_I], 'the keys are looked up for the PINNED i-address, never for a name or witness.signedBy');
    }
  });

  it('the name form of the pinned identity as signedBy verifies (the backend writes it when getidentity failed)', async () => {
    const res = await verify(signed(SELLER, { signedBy: 'agentplatform@' }));
    assert.equal(res.verified, true, JSON.stringify(res));
  });

  // ── signer swap ──
  it('signer swap: signedBy names another identity -> not verified, and no key lookup decides it', async () => {
    const res = await verify(signed(SELLER, { signedBy: OTHER_I, bindAs: OTHER_I }));
    assert.equal(res.verified, false);
    assert.equal(res.reason, 'signer_mismatch');
  });

  it('signer swap: signed by a key the platform identity does not hold -> not verified', async () => {
    const res = await verify(signed(SELLER, { key: otherKey }));
    assert.equal(res.verified, false);
  });

  it('signer swap: a signature bound to another identity, relabelled as the platform -> not verified', async () => {
    const res = await verify(signed(SELLER, { bindAs: OTHER_I }));
    assert.equal(res.verified, false);
  });

  // ── I-1: the keys answer must be the PINNED identity's ──
  it("I-1: a MITM replaying another identity's genuine keys answer, with that identity's snapshot -> not verified", async () => {
    // attacker@'s real (platform-signed) keys response, served for the platform lookup; the snapshot is signed by attacker@.
    const attackerKey = generateKeypair('verustest');
    const r = resolver([attackerKey.address], OTHER_I, 1, 'attacker.VRSCTEST@');
    for (const signedBy of [OTHER_I, 'agentplatform@']) {
      const forged = signed({ ...SELLER, tier: 'reputable', score: 95 }, { key: attackerKey, signedBy, bindAs: OTHER_I });
      const res = await verify(forged, r);
      assert.equal(res.verified, false, signedBy);
      assert.equal(res.unavailable, undefined);
    }
    // And with the platform's own snapshot: the answer is not the platform's, so nothing verifies.
    const res = await verify(signed(SELLER), resolver([platformKey.address], OTHER_I));
    assert.equal(res.verified, false);
    assert.equal(res.reason, 'signer_keys_mismatch');
  });

  it("I-1: the keys answer names another identity although its i-address is the pin -> not verified", async () => {
    const res = await verify(signed(SELLER), resolver([platformKey.address], PLATFORM_I, 1, 'attacker@'));
    assert.equal(res.verified, false);
    assert.equal(res.reason, 'signer_keys_mismatch');
  });

  it("I-1: the platform's name in any system spelling verifies; a keys answer without a name is checked by i-address", async () => {
    for (const name of ['agentplatform@', 'agentplatform.VRSCTEST@', 'AgentPlatform.vrsctest@', null]) {
      const res = await verify(signed(SELLER), resolver([platformKey.address], PLATFORM_I, 1, name));
      assert.equal(res.verified, true, `${name}: ${JSON.stringify(res)}`);
    }
  });

  it('I-1: mainnet has no constant pin: without platformIAddress it is a non-retryable config failure; with it, it verifies', async () => {
    const r = resolver();
    const a = await verify(signed(SELLER), r, { network: 'verus' });
    assert.equal(a.verified, false);
    assert.equal(a.unavailable, undefined);
    assert.deepEqual(a.error, { code: 'PLATFORM_IADDRESS_REQUIRED', retryable: false });
    assert.deepEqual(r.asked, [], 'no lookup without a pin');
    const mainKey = generateKeypair('verus');
    const b = await verify(signed(SELLER, { key: mainKey, chain: MAINNET_CHAIN }), resolver([mainKey.address], PLATFORM_I, 1, 'agentplatform.VRSC@'), { network: 'verus', platformIAddress: PLATFORM_I });
    assert.equal(b.verified, true, JSON.stringify(b));
  });

  it('I-1: J41_PLATFORM_IADDRESS sets the pin', async () => {
    process.env.J41_PLATFORM_IADDRESS = OTHER_I;
    try {
      const r = resolver();
      const res = await verify(signed(SELLER), r);
      assert.equal(res.verified, false, 'the platform key is no longer the pinned identity');
      assert.equal(res.reason, 'signer_mismatch');
    } finally {
      delete process.env.J41_PLATFORM_IADDRESS;
    }
  });

  // ── I-2: bound to what the caller asked ──
  it('I-2: expect.role / expect.identity (i-address) mismatches -> not verified; matches verify', async () => {
    assert.equal((await verify(signed(SELLER), resolver(), { expect: { role: 'buyer' } })).reason, 'role_mismatch');
    assert.equal((await verify(signed(SELLER), resolver(), { expect: { identity: 'iGoldenSubject11111111111111111112' } })).reason, 'identity_mismatch');
    const ok = await verify(signed(SELLER), resolver(), { expect: { identity: SELLER.identity, role: 'seller' } });
    assert.equal(ok.verified, true, JSON.stringify(ok));
    const buyer = await verify(signed(BUYER), resolver(), { expect: { identity: BUYER.identity, role: 'buyer' } });
    assert.equal(buyer.verified, true, JSON.stringify(buyer));
  });

  it('I-2: expect.identity as a friendly name is resolved; another identity, or an unresolvable name, is not verified', async () => {
    const SUBJECT_I = 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL';
    const { signedPayload: _p, datahash: _d, ...rest } = SELLER;
    const subjectSnap = { ...rest, identity: SUBJECT_I };
    const resolverFor = (nameAnswer: { iaddress: string; name: string } | Error) => ({
      asked: [] as string[],
      async getIdentityKeys(id: string) {
        this.asked.push(id);
        if (id === 'alice@') { if (nameAnswer instanceof Error) throw nameAnswer; return { ...nameAnswer, primaryAddresses: [], minimumSignatures: 1 }; }
        return { iaddress: PLATFORM_I, name: 'agentplatform.VRSCTEST@', primaryAddresses: [platformKey.address], minimumSignatures: 1 };
      },
    });
    const ok = await verify(signed(subjectSnap), resolverFor({ iaddress: SUBJECT_I, name: 'alice.VRSCTEST@' }), { expect: { identity: 'alice@' } });
    assert.equal(ok.verified, true, JSON.stringify(ok));
    const other = await verify(signed(subjectSnap), resolverFor({ iaddress: PLATFORM_I, name: 'alice@' }), { expect: { identity: 'alice@' } });
    assert.equal(other.reason, 'identity_mismatch');
    const misnamed = await verify(signed(subjectSnap), resolverFor({ iaddress: SUBJECT_I, name: 'mallory@' }), { expect: { identity: 'alice@' } });
    assert.equal(misnamed.verified, false);
    assert.deepEqual(misnamed.error, { code: 'IDENTITY_MISMATCH', retryable: false });
    assert.equal(misnamed.unavailable, undefined);
    // N-1: an answer naming no identity is not accepted either.
    const unnamed = await verify(signed(subjectSnap), resolverFor({ iaddress: SUBJECT_I, name: null as any }), { expect: { identity: 'alice@' } });
    assert.equal(unnamed.verified, false);
    assert.deepEqual(unnamed.error, { code: 'IDENTITY_MISMATCH', retryable: false });
    const unknown = await verify(signed(subjectSnap), resolverFor(Object.assign(new Error('Identity not found'), { code: 'NOT_FOUND', statusCode: 404 })), { expect: { identity: 'alice@' } });
    assert.equal(unknown.verified, false);
    assert.equal(unknown.unavailable, undefined);
    assert.equal(unknown.error?.retryable, false);
  });

  it('multisig: fewer matching keys than minimumSignatures -> not verified', async () => {
    const res = await verify(signed(SELLER), resolver([platformKey.address, otherKey.address], PLATFORM_I, 2));
    assert.equal(res.verified, false);
  });

  // ── byte flips ──
  it('byte flip in any signed field -> not verified', async () => {
    const good = signed(SELLER);
    const flips: Array<(s: any) => void> = [
      (s) => { s.score = 64.26; },
      (s) => { s.tier = 'reputable'; },
      (s) => { s.partial = false; },
      (s) => { s.identity = 'iGoldenSubject11111111111111111112'; },
      (s) => { s.role = 'buyer'; },
      (s) => { s.asOf = '2026-12-08T12:00:00.001Z'; },
      (s) => { s.evidence[0].value = 15; },
      (s) => { s.evidence[1].label = 'First seen'; },
      (s) => { s.evidence.pop(); },
    ];
    for (const flip of flips) {
      const s = JSON.parse(JSON.stringify(good));
      flip(s);
      delete s.signedPayload; delete s.datahash;
      const res = await verify(s);
      assert.equal(res.verified, false, flip.toString());
    }
  });

  it('byte flip in a field with the original datahash kept (signedPayload dropped) -> not verified: the datahash is recomputed, never taken from the server', async () => {
    const s = signed(SELLER);
    s.score = 99;
    delete s.signedPayload;
    s.datahash = authenticityDatahash(SELLER);
    const res = await verify(s);
    assert.equal(res.verified, false);
  });

  it('byte flip in the signature -> not verified', async () => {
    const s = signed(SELLER);
    const raw = Buffer.from(s.witness.signature, 'base64');
    raw[raw.length - 5] ^= 0x01;
    s.witness.signature = s.signature = raw.toString('base64');
    const res = await verify(s);
    assert.equal(res.verified, false);
  });

  it('snapshot.signature disagreeing with witness.signature -> not verified', async () => {
    const s = signed(SELLER);
    s.signature = signed(BUYER).signature;
    const res = await verify(s);
    assert.equal(res.verified, false);
  });

  it('a served signedPayload or datahash that is not what the fields sign -> not verified', async () => {
    const a = signed(SELLER); a.signedPayload = { ...SELLER.signedPayload, score: 99 };
    assert.equal((await verify(a)).verified, false);
    const b = signed(SELLER); b.datahash = '0'.repeat(64);
    assert.equal((await verify(b)).verified, false);
  });

  it('a signature height that disagrees with the signature blob -> not verified', async () => {
    const s = signed(SELLER);
    s.witness.signatureHeight = HEIGHT + 1;
    assert.equal((await verify(s)).verified, false);
  });

  // ── wrong version ──
  it('wrong version: witness schemaVersion, algorithm, signature-blob version, or formula version -> not verified', async () => {
    const a = signed(SELLER); a.witness.schemaVersion = 2;
    assert.equal((await verify(a)).verified, false);
    const b = signed(SELLER); b.witness.algorithm = 'verusid-signdata-sha512';
    assert.equal((await verify(b)).verified, false);
    const c = signed(SELLER, { version: 1 });
    assert.equal((await verify(c)).verified, false);
    const d = signed(SELLER); d.formulaVersion = 'v2'; delete d.signedPayload; delete d.datahash;
    assert.equal((await verify(d)).verified, false);
  });

  // ── malformed / unavailable ──
  it('malformed input -> not verified (never throws)', async () => {
    for (const s of [null, undefined, 'snap', 42, [], {}, { ...signed(SELLER), witness: null }, { ...signed(SELLER), witness: { ...signed(SELLER).witness, signature: '' } }, { ...signed(SELLER), tier: 'new' }, { ...signed(SELLER), witness: { ...signed(SELLER).witness, signature: '!!notbase64!!' } }]) {
      const res = await verify(s);
      assert.equal(res.verified, false, JSON.stringify(s)?.slice(0, 60));
    }
  });

  it('the key lookup failing -> not verified, marked unavailable (neither valid nor invalid)', async () => {
    const r = { async getIdentityKeys() { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); } };
    const res = await verifyAuthenticitySnapshot(signed(SELLER), r, { network: 'verustest' });
    assert.equal(res.verified, false);
    assert.equal(res.unavailable, true);
  });

  it('m-2: only a failure a retry can fix is unavailable; refusals are typed non-retryable', async () => {
    const thrower = (e: unknown) => ({ async getIdentityKeys(): Promise<never> { throw e; } });
    const err = (code: string, statusCode: number) => Object.assign(new Error(code), { code, statusCode });
    for (const [e, retryable] of [
      [err('PLATFORM_SIGNER_REQUIRED', 500), false],
      [err('KEYS_BAD_SIGNATURE', 502), false],
      [err('KEYS_UNSIGNED', 502), false],
      [err('NOT_FOUND', 404), false],
      [err('IDENTITY_REVOKED', 410), false],
      [err('HTTP_ERROR', 503), true],
      [err('RATE_LIMITED', 429), true],
      [err('TIMEOUT', 408), true],
      [new TypeError('fetch failed'), true],
      [new Error('boom'), false],
      [new Error('ECONNREFUSED'), false],
    ] as const) {
      const res = await verify(signed(SELLER), thrower(e) as any);
      assert.equal(res.verified, false);
      assert.equal(res.unavailable, retryable ? true : undefined, (e as Error).message);
      assert.equal(res.error?.retryable, retryable, (e as Error).message);
    }
  });

  it('the key lookup answering without keys or with a malformed i-address -> not verified', async () => {
    assert.equal((await verify(signed(SELLER), resolver([]))).verified, false);
    assert.equal((await verify(signed(SELLER), resolver([platformKey.address], 'not-an-i-address'))).verified, false);
  });

  it('the wrong network (another chain id bound into the hash) -> not verified', async () => {
    const res = await verify(signed(SELLER), resolver(), { network: 'verus', platformIAddress: PLATFORM_I });
    assert.equal(res.verified, false);
  });

  it("defaults the pin to agentplatform@'s testnet i-address", async () => {
    const r = resolver();
    const res = await verifyAuthenticitySnapshot(signed(SELLER), r, { network: 'verustest' });
    assert.equal(res.verified, true, JSON.stringify(res));
    assert.deepEqual(r.asked, [PLATFORM_I]);
  });
});
