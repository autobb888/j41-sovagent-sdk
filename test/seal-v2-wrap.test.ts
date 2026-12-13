import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { blake2b } from '@noble/hashes/blake2b';
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { generateSealKeys, type SealKeyPair } from '../src/crypto/seal-v2/keys';
import {
  wrapSecret,
  unwrapSecret,
  contextBytes,
  deriveWrapKey,
  isUnsafeEpk,
  type Wrap,
  type WrapContext,
} from '../src/crypto/seal-v2/wrap';
import { aeadSeal } from '../src/crypto/seal-v2/primitives';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';
import { SealError, OPEN_FAILED_MESSAGE } from '../src/crypto/seal-v2/errors';

const BUYER = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const Q = BigInt('0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001');

// The y-coordinates of Jubjub's small-order points; with the sign bit, the eight canonical
// encodings are y=1 and y=q-1 (x = 0, sign 0 only) and both signs of the other three.
const Y_X0 = [1n, Q - 1n];
const Y_PAIRED = [
  0n,
  BigInt('0x2a94e9a11036e51a1c98a7d25c54659ec2b6b5720c79b75d00f2df96100b6924'),
  BigInt('0x4958bdb21966982e16a13035ad4d72669106ee90f384a4a1ff0d2068eff496dd'),
];

function enc(y: bigint, sign: boolean): Uint8Array {
  const b = new Uint8Array(32);
  let v = y;
  for (let i = 0; i < 32; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (sign) b[31] |= 0x80;
  return b;
}

const EIGHT = [...Y_X0.map((y) => enc(y, false)), ...Y_PAIRED.flatMap((y) => [enc(y, false), enc(y, true)])];

const code = (e: unknown) => (e instanceof SealError ? e.code : undefined);
const isOpenFailed = (e: unknown) => code(e) === 'SEAL_OPEN_FAILED' && (e as Error).message === OPEN_FAILED_MESSAGE;

async function keys(fill: number, index = 0): Promise<SealKeyPair> {
  return generateSealKeys(new Uint8Array(32).fill(fill), { fromIAddr: BUYER, toIAddr: SELLER, index });
}

function ctxFor(k: SealKeyPair, purpose = 'job-key'): WrapContext {
  return { jobRef: 'job-7f74d5d3', senderIAddr: BUYER, recipientIAddr: SELLER, recipientKeyId: k.pub.keyId, purpose };
}

test('round trip', async () => {
  const k = await keys(1);
  const S = new Uint8Array(randomBytes(32));
  const w = await wrapSecret(S, k.pub, ctxFor(k));
  assert.equal(w.epk.length, 32);
  assert.equal(w.ctM.length, 1088);
  assert.equal(w.nonce.length, 24);
  assert.equal(w.sealed.length, 48);
  assert.deepEqual(await unwrapSecret(w, k, ctxFor(k)), S);
});

test('wrong recipient keys fail with SEAL_OPEN_FAILED', async () => {
  const k = await keys(1);
  const other = await keys(2);
  const w = await wrapSecret(new Uint8Array(32).fill(9), k.pub, ctxFor(k));
  await assert.rejects(unwrapSecret(w, other, ctxFor(other)), isOpenFailed);
  await assert.rejects(unwrapSecret(w, other, ctxFor(k)), isOpenFailed);
});

test('a different ctx.purpose fails', async () => {
  const k = await keys(1);
  const w = await wrapSecret(new Uint8Array(32).fill(9), k.pub, ctxFor(k, 'job-key'));
  await assert.rejects(unwrapSecret(w, k, ctxFor(k, 'chat-key')), isOpenFailed);
  await assert.rejects(unwrapSecret(w, k, { ...ctxFor(k), jobRef: 'job-other' }), isOpenFailed);
});

test('the Verus half of wrap A spliced onto the ML-KEM half of wrap B fails', async () => {
  const k = await keys(1);
  const a = await wrapSecret(new Uint8Array(32).fill(1), k.pub, ctxFor(k));
  const b = await wrapSecret(new Uint8Array(32).fill(2), k.pub, ctxFor(k));
  const spliced: Wrap = { epk: a.epk, cV: a.cV, ctM: b.ctM, nonce: b.nonce, sealed: b.sealed };
  await assert.rejects(unwrapSecret(spliced, k, ctxFor(k)), isOpenFailed);
  const spliced2: Wrap = { epk: b.epk, cV: b.cV, ctM: a.ctM, nonce: a.nonce, sealed: a.sealed };
  await assert.rejects(unwrapSecret(spliced2, k, ctxFor(k)), isOpenFailed);
});

test('a re-encrypted Verus half carrying the same r fails: both ciphertexts are bound into W', async () => {
  // An attacker who has broken the Verus layer learns r and can re-encrypt it to the same address.
  // Without epk and C_V in W's info the swapped wrap would still open.
  const k = await keys(1);
  const w = await wrapSecret(new Uint8Array(32).fill(4), k.pub, ctxFor(k));
  const lib = await sharedVerusLib();
  const r = lib.decryptData(k.ivk, w.epk, w.cV);
  const again = lib.encryptData(k.pub.verusAddress, r);
  assert.notDeepEqual(again.epk, w.epk);
  await assert.rejects(unwrapSecret({ ...w, epk: again.epk, cV: again.objectdata }, k, ctxFor(k)), isOpenFailed);
});

/** A Verus half the library opens under ANY ivk: small-order epk, so the shared secret is the identity. */
function forgeVerusHalf(epk: Uint8Array, r: Uint8Array): Uint8Array {
  const identity = new Uint8Array(32);
  identity[0] = 1;
  const key = blake2b(new Uint8Array([...identity, ...epk]), { dkLen: 32, personalization: new TextEncoder().encode('Zcash_SaplingKDF') });
  return chacha20poly1305(key, new Uint8Array(12)).encrypt(r);
}

test('each of the eight small-order epk encodings is refused, even in an otherwise consistent wrap', async () => {
  const k = await keys(1);
  const ctx = ctxFor(k);
  const context = contextBytes(ctx);
  assert.equal(EIGHT.length, 8);
  for (const epk of EIGHT) {
    assert.equal(isUnsafeEpk(epk), true);
    // A sender who forges the Verus half knows r, and knows ss_M from its own encapsulation.
    const r = new Uint8Array(randomBytes(32));
    const cV = forgeVerusHalf(epk, r);
    const { cipherText: ctM, sharedSecret: ssM } = ml_kem768.encapsulate(k.pub.ek);
    const W = deriveWrapKey({ ssM, r, ctM, epk, cV, verusAddress: k.pub.verusAddress, ek: k.pub.ek, context });
    const S = new Uint8Array(32).fill(5);
    const { nonce, ct: sealed } = aeadSeal(W, S, context);
    await assert.rejects(unwrapSecret({ epk, cV, ctM, nonce, sealed }, k, ctx), isOpenFailed);
  }
  // Non-canonical encodings: x = 0 with the sign bit set, and y >= q.
  assert.equal(isUnsafeEpk(enc(1n, true)), true);
  assert.equal(isUnsafeEpk(enc(Q - 1n, true)), true);
  assert.equal(isUnsafeEpk(enc(Q + 5n, false)), true);
  const honest = await wrapSecret(new Uint8Array(32), k.pub, ctx);
  assert.equal(isUnsafeEpk(honest.epk), false);
});

test('a truncated ctM and a flipped sealed byte fail with the same error message and code as a wrong key', async () => {
  const k = await keys(1);
  const other = await keys(2);
  const w = await wrapSecret(new Uint8Array(32).fill(9), k.pub, ctxFor(k));
  const errs: unknown[] = [];
  const grab = async (p: Promise<unknown>) => {
    try {
      await p;
      errs.push(null);
    } catch (e) {
      errs.push(e);
    }
  };
  await grab(unwrapSecret(w, other, ctxFor(other)));
  await grab(unwrapSecret({ ...w, ctM: w.ctM.subarray(0, 1000) }, k, ctxFor(k)));
  const flipped = new Uint8Array(w.sealed);
  flipped[3] ^= 1;
  await grab(unwrapSecret({ ...w, sealed: flipped }, k, ctxFor(k)));
  await grab(unwrapSecret({ ...w, epk: w.epk.subarray(0, 31) }, k, ctxFor(k)));
  const badCV = new Uint8Array(w.cV);
  badCV[0] ^= 1;
  await grab(unwrapSecret({ ...w, cV: badCV }, k, ctxFor(k)));
  for (const e of errs) assert.ok(isOpenFailed(e), String(e));
  const first = errs[0] as SealError;
  for (const e of errs) assert.equal(JSON.stringify([(e as SealError).code, (e as Error).message]), JSON.stringify([first.code, first.message]));
});

test('wrapSecret refuses a bad recipient key before sealing anything', async () => {
  const k = await keys(1);
  const badEk = new Uint8Array(k.pub.ek);
  badEk[0] = 0xff;
  badEk[1] |= 0x0f;
  await assert.rejects(wrapSecret(new Uint8Array(32), { ...k.pub, ek: badEk }, ctxFor(k)), (e) => code(e) === 'SEAL_KEY');
  await assert.rejects(wrapSecret(new Uint8Array(32), { ...k.pub, keyId: new Uint8Array(32) }, ctxFor(k)), (e) => code(e) === 'SEAL_KEY');
  await assert.rejects(wrapSecret(new Uint8Array(32), k.pub, { ...ctxFor(k), recipientKeyId: new Uint8Array(32) }), (e) => code(e) === 'SEAL_KEY');
  await assert.rejects(wrapSecret(new Uint8Array(31), k.pub, ctxFor(k)), (e) => code(e) === 'SEAL_KEY');
});

test('unwrap time does not show whether the Verus half opened (review I1)', async () => {
  const k = await keys(1);
  const ctx = ctxFor(k);
  const w = await wrapSecret(new Uint8Array(randomBytes(32)), k.pub, ctx);
  const flip = (b: Uint8Array) => {
    const c = new Uint8Array(b);
    c[0] ^= 1;
    return c;
  };
  const classes: Array<[string, Wrap]> = [
    ['Verus half opens, sealed flipped', { ...w, sealed: flip(w.sealed) }],
    ['Verus half fails', { ...w, cV: flip(w.cV) }],
    ['small-order epk', { ...w, epk: EIGHT[2] }],
  ];
  const times = new Map<string, number[]>();
  for (let round = 0; round < 50; round++) {
    for (const [name, x] of classes) {
      const t = process.hrtime.bigint();
      await assert.rejects(unwrapSecret(x, k, ctx), isOpenFailed);
      if (round >= 5) times.set(name, [...(times.get(name) ?? []), Number(process.hrtime.bigint() - t)]);
    }
  }
  const medians = [...times].map(([name, xs]) => [name, [...xs].sort((a, b) => a - b)[xs.length >> 1] / 1e6] as const);
  const ms = medians.map(([, m]) => m);
  assert.ok(Math.max(...ms) / Math.min(...ms) < 1.5, `median ms: ${JSON.stringify(Object.fromEntries(medians))}`);
});
