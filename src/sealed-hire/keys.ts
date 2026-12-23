/**
 * The keys of a sealed hire.
 *
 *   K_packet = HKDF(K_hire, "j41/v2/packet", hireNonce)      opens the order, and nothing else
 *   K_job    = HKDF(K_hire ‖ s, "j41/v2/job", jobRef)        K_hire is the buyer's part, s the seller's
 *   K_b2s, K_s2b                                             one for each direction (seal-v2's deriveDirectionKeys)
 *   frame key = HKDF(K_b2s or K_s2b, "j41/v2/msg", header)   opens one message, and nothing else
 *   confirm  = HMAC(K_job, "j41/v2/confirm" ‖ jobRef ‖ role)
 *
 * `s` is sealed for the buyer's key of this one hire, never for the seller's intake key. So whoever steals an intake key
 * later reads the orders sealed for it, and no message, file or delivery.
 */
import { randomBytes } from '@noble/ciphers/webcrypto';
import { ed25519 } from '@noble/curves/ed25519';
import { hmac } from '@noble/hashes/hmac';
import { deriveDirectionKeys } from '../crypto/seal-v2/frame';
import { hkdf32 } from '../crypto/seal-v2/primitives';
import { concat, fixedB64u, isHash, lp, sha256, toHex, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';

export type HireRole = 'buyer' | 'seller';
/** Where random numbers come from. Only vectors and tests give one of their own. */
export type RandomBytes = (n: number) => Uint8Array;

export interface HireKeys {
  ref: string;
  /** Never given to anybody, SovGuard included; nor are the next two. */
  job: Uint8Array;
  b2s: Uint8Array;
  s2b: Uint8Array;
}

const KEY_BYTES = 32;

export function key32(field: string, v: unknown): Uint8Array {
  if (!(v instanceof Uint8Array) || v.length !== KEY_BYTES) throw new SealedHireError('HIRE_VALUE', field);
  return v;
}

/** Whether signatures can be checked with this Ed25519 key at all. One of small order is no one's key, and the check refuses it. */
export function isSigKey(s: unknown): boolean {
  const b = fixedB64u(s, KEY_BYTES);
  try {
    return b !== null && !ed25519.Point.fromHex(b, false).isSmallOrder();
  } catch {
    return false;
  }
}

/** Exactly n fresh bytes. */
export function fresh(random: RandomBytes | undefined, n: number): Uint8Array {
  const out = (random ?? randomBytes)(n);
  if (!(out instanceof Uint8Array) || out.length !== n) throw new SealedHireError('HIRE_VALUE', 'random');
  return out;
}

export function packetKey(kHire: Uint8Array, hireNonce: string): Uint8Array {
  if (!isHash(hireNonce)) throw new SealedHireError('HIRE_VALUE', 'hireNonce');
  return hkdf32('j41/v2/packet', key32('kHire', kHire), lp(utf8(hireNonce)));
}

/** The keys that both sides have once the hire is taken. They come out the same each time, so only kHire and s are kept. */
export function jobKeys(kHire: Uint8Array, s: Uint8Array, ref: string): HireKeys {
  if (!isHash(ref)) throw new SealedHireError('HIRE_VALUE', 'job');
  const both = concat(key32('kHire', kHire), key32('s', s));
  const job = hkdf32('j41/v2/job', both, lp(utf8(ref)));
  both.fill(0);
  return { ref, job, ...deriveDirectionKeys(job) };
}

/** Proof that this side has the hire's key, 64 hex digits. The seller's goes with the accept, and is checked before paying. */
export function confirmTag(keys: HireKeys, role: HireRole): string {
  if (role !== 'buyer' && role !== 'seller') throw new SealedHireError('HIRE_VALUE', 'role');
  return toHex(hmac(sha256, key32('job', keys.job), utf8(`j41/v2/confirm${keys.ref}${role}`)));
}
