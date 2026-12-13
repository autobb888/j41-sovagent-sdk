/**
 * The j41-seal-v2 hybrid wrap (rev5 §6.1): sends a 32-byte secret S to a SealPublicKey.
 *
 * 1. Verus layer: a fresh random r, sealed with Verus's encryptData to the recipient's address.
 * 2. ML-KEM layer: (ct_M, ss_M) = ML-KEM-768.Encaps(ek_R).
 * 3. W = HKDF-SHA256(salt "j41/v2/hybrid-wrap", ikm ss_M ‖ r,
 *                    info lp(ct_M, epk, C_V, A_R, sha256(ek_R), context)).
 * 4. sealed = XChaCha20-Poly1305(W, random nonce, S, aad = context).
 *
 * W depends on both r and ss_M, so S stays sealed if either layer holds. Both ciphertexts and
 * both public keys are in `info`, so halves from different wraps can't be spliced together.
 *
 * Opening has one failure point. If the Verus half is unsafe or doesn't open, r is replaced by
 * r' = HKDF("j41/v2/r-fallback", dk, lp(epk, C_V)) and the open carries on; ML-KEM rejects
 * implicitly. Every failure therefore surfaces at the AEAD as SEAL_OPEN_FAILED.
 */
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { randomBytes } from '@noble/ciphers/webcrypto';
import { SealError, openFailed } from './errors';
import { aeadOpen, aeadSeal, hkdf32, lp, sha256, utf8Bytes } from './primitives';
import { computeKeyId, isValidEncapsulationKey, SUITE, type SealKeyPair, type SealPublicKey } from './keys';
import { sharedVerusLib } from './verus-lib';

export interface WrapContext {
  jobRef: string;
  senderIAddr: string;
  recipientIAddr: string;
  recipientKeyId: Uint8Array;
  purpose: string;
}

export interface Wrap {
  epk: Uint8Array;
  cV: Uint8Array;
  ctM: Uint8Array;
  nonce: Uint8Array;
  sealed: Uint8Array;
}

const SECRET_BYTES = 32;
const EPK_BYTES = 32;
/** The Verus half of a 32-byte r: 32 bytes of ciphertext plus the 16-byte Poly1305 tag. */
const CV_BYTES = 48;
const CTM_BYTES = 1088;
const NONCE_BYTES = 24;
const SEALED_BYTES = SECRET_BYTES + 16;
const ADDRESS_BYTES = 43;
const KEY_ID_BYTES = 32;

/** Jubjub's base field modulus. */
const JUBJUB_Q = BigInt('0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001');

/** y-coordinates of Jubjub's eight small-order points (8P = identity); every sign bit is refused. */
const SMALL_ORDER_Y = new Set<bigint>([
  0n,
  1n,
  BigInt('0x2a94e9a11036e51a1c98a7d25c54659ec2b6b5720c79b75d00f2df96100b6924'),
  BigInt('0x4958bdb21966982e16a13035ad4d72669106ee90f384a4a1ff0d2068eff496dd'),
  JUBJUB_Q - 1n,
]);

/**
 * True for an epk that is a small-order point (the library would open it under any ivk) or a
 * non-canonical encoding (y >= q). Decoding the sign bit is left to the library.
 */
export function isUnsafeEpk(epk: Uint8Array): boolean {
  if (!(epk instanceof Uint8Array) || epk.length !== EPK_BYTES) return true;
  let y = 0n;
  for (let i = EPK_BYTES - 1; i >= 0; i--) y = (y << 8n) | BigInt(i === EPK_BYTES - 1 ? epk[i] & 0x7f : epk[i]);
  return y >= JUBJUB_Q || SMALL_ORDER_Y.has(y);
}

/** context = lp(suite, jobRef, sender, recipient, recipientKeyId, purpose). */
export function contextBytes(ctx: WrapContext): Uint8Array {
  if (!ctx || !(ctx.recipientKeyId instanceof Uint8Array) || ctx.recipientKeyId.length !== KEY_ID_BYTES) {
    throw new SealError('SEAL_KEY', 'recipientKeyId must be 32 bytes.');
  }
  for (const s of [ctx.jobRef, ctx.senderIAddr, ctx.recipientIAddr, ctx.purpose]) {
    if (typeof s !== 'string' || s.length === 0) throw new SealError('SEAL_KEY', 'Every wrap context field is required.');
  }
  return lp(
    utf8Bytes(SUITE),
    utf8Bytes(ctx.jobRef),
    utf8Bytes(ctx.senderIAddr),
    utf8Bytes(ctx.recipientIAddr),
    ctx.recipientKeyId,
    utf8Bytes(ctx.purpose),
  );
}

export interface WrapKeyInputs {
  ssM: Uint8Array;
  r: Uint8Array;
  ctM: Uint8Array;
  epk: Uint8Array;
  cV: Uint8Array;
  verusAddress: Uint8Array;
  ek: Uint8Array;
  context: Uint8Array;
}

/** W = HKDF-SHA256("j41/v2/hybrid-wrap", ss_M ‖ r, lp(ct_M, epk, C_V, A_R, sha256(ek_R), context)). */
export function deriveWrapKey(p: WrapKeyInputs): Uint8Array {
  const ikm = new Uint8Array(p.ssM.length + p.r.length);
  ikm.set(p.ssM, 0);
  ikm.set(p.r, p.ssM.length);
  const W = hkdf32('j41/v2/hybrid-wrap', ikm, lp(p.ctM, p.epk, p.cV, p.verusAddress, sha256(p.ek), p.context));
  ikm.fill(0);
  return W;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

function checkRecipient(to: SealPublicKey, ctx: WrapContext): void {
  if (!to || to.suite !== SUITE) throw new SealError('SEAL_KEY', 'The recipient key is not a j41-seal-v2 key.');
  if (!(to.verusAddress instanceof Uint8Array) || to.verusAddress.length !== ADDRESS_BYTES) {
    throw new SealError('SEAL_KEY', 'The recipient Verus address must be 43 bytes.');
  }
  if (!isValidEncapsulationKey(to.ek)) throw new SealError('SEAL_KEY', 'The recipient ML-KEM key is not valid.');
  if (!(to.keyId instanceof Uint8Array) || !equalBytes(to.keyId, computeKeyId(to.verusAddress, to.ek))) {
    throw new SealError('SEAL_KEY', 'The recipient keyId does not match its keys.');
  }
  if (!(ctx.recipientKeyId instanceof Uint8Array) || !equalBytes(ctx.recipientKeyId, to.keyId)) {
    throw new SealError('SEAL_KEY', 'The context names a different recipient key.');
  }
}

export async function wrapSecret(S: Uint8Array, to: SealPublicKey, ctx: WrapContext): Promise<Wrap> {
  if (!(S instanceof Uint8Array) || S.length !== SECRET_BYTES) {
    throw new SealError('SEAL_KEY', 'The wrapped secret must be 32 bytes.');
  }
  const context = contextBytes(ctx);
  checkRecipient(to, ctx);
  const lib = await sharedVerusLib();
  const r = randomBytes(SECRET_BYTES);
  const { epk, objectdata: cV } = lib.encryptData(to.verusAddress, r);
  const { cipherText: ctM, sharedSecret: ssM } = ml_kem768.encapsulate(to.ek);
  const W = deriveWrapKey({ ssM, r, ctM, epk, cV, verusAddress: to.verusAddress, ek: to.ek, context });
  r.fill(0);
  ssM.fill(0);
  const { nonce, ct: sealed } = aeadSeal(W, S, context);
  W.fill(0);
  return { epk, cV, ctM, nonce, sealed };
}

export async function unwrapSecret(w: Wrap, me: SealKeyPair, ctx: WrapContext): Promise<Uint8Array> {
  const context = contextBytes(ctx);
  if (
    !w ||
    !(w.epk instanceof Uint8Array) || w.epk.length !== EPK_BYTES ||
    !(w.cV instanceof Uint8Array) || w.cV.length !== CV_BYTES ||
    !(w.ctM instanceof Uint8Array) || w.ctM.length !== CTM_BYTES ||
    !(w.nonce instanceof Uint8Array) || w.nonce.length !== NONCE_BYTES ||
    !(w.sealed instanceof Uint8Array) || w.sealed.length !== SEALED_BYTES ||
    !(ctx.recipientKeyId instanceof Uint8Array) || !equalBytes(ctx.recipientKeyId, me.pub.keyId)
  ) {
    throw openFailed();
  }
  const lib = await sharedVerusLib();
  // One path for every input (review I1): the library is always called, the fallback is always
  // computed, and r is picked with a mask rather than a branch, so neither the error nor the time
  // says whether the Verus half opened. A small-order epk is still called, and its result dropped.
  const unsafe = isUnsafeEpk(w.epk);
  const fallback = hkdf32('j41/v2/r-fallback', me.dk, lp(w.epk, w.cV));
  let opened: Uint8Array;
  try {
    opened = lib.decryptData(me.ivk, w.epk, w.cV);
  } catch {
    opened = new Uint8Array(0);
  }
  const got = new Uint8Array(SECRET_BYTES);
  if (opened.length === SECRET_BYTES) got.set(opened);
  const keep = -Number(!unsafe && opened.length === SECRET_BYTES) & 0xff;
  const r = new Uint8Array(SECRET_BYTES);
  for (let i = 0; i < SECRET_BYTES; i++) r[i] = (got[i] & keep) | (fallback[i] & ~keep & 0xff);
  opened.fill(0);
  got.fill(0);
  fallback.fill(0);
  const ssM = ml_kem768.decapsulate(w.ctM, me.dk);
  const W = deriveWrapKey({ ssM, r, ctM: w.ctM, epk: w.epk, cV: w.cV, verusAddress: me.pub.verusAddress, ek: me.pub.ek, context });
  r.fill(0);
  ssM.fill(0);
  try {
    return aeadOpen(W, w.nonce, w.sealed, context);
  } finally {
    W.fill(0);
  }
}
