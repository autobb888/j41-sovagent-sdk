/** What a caller gives: 32 bytes, a signing key, fresh random numbers. It imports little, so SovGuard's copy can have it too. */
import { randomBytes } from '@noble/ciphers/webcrypto';
import { ed25519 } from '@noble/curves/ed25519';
import { fixedB64u } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';

/** Where random numbers come from. Only vectors and tests give one of their own. */
export type RandomBytes = (n: number) => Uint8Array;

const KEY_BYTES = 32;

export function key32(field: string, v: unknown): Uint8Array {
  if (!(v instanceof Uint8Array) || v.length !== KEY_BYTES) throw new SealedHireError('HIRE_VALUE', field);
  return v;
}

/** Whether signatures can be checked with this Ed25519 key at all. One of small order is no one's key, and the check refuses it. */
export function isSigKey(s: unknown): s is string {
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
