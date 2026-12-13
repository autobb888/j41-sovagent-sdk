/**
 * j41-seal-v2 primitives: length-prefixing, HKDF-SHA256, XChaCha20-Poly1305 and padding.
 *
 * - Every hashed or concatenated structure goes through `lp` (4-byte big-endian length, then
 *   the bytes), so no two different part lists encode the same way.
 * - AEAD nonces are 24 random bytes, never derived from anything.
 * - Padding: a 2-byte big-endian length, the content, then zeros, filling exactly one bucket.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { randomBytes } from '@noble/ciphers/webcrypto';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { SealError, openFailed } from './errors';

export const BUCKETS: readonly number[] = Object.freeze([256, 1024, 4096, 16384]);
const LEN_BYTES = 2;
/** The most content `pad` accepts: the top bucket less its 2-byte length. */
export const MAX_PADDED_CONTENT = BUCKETS[BUCKETS.length - 1] - LEN_BYTES;

const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const utf8 = new TextEncoder();

export function lp(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += 4 + p.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const p of parts) {
    view.setUint32(at, p.length, false);
    out.set(p, at + 4);
    at += 4 + p.length;
  }
  return out;
}

export function utf8Bytes(s: string): Uint8Array {
  return utf8.encode(s);
}

/** HKDF-SHA256 to 32 bytes. `salt` is a `j41/v2/<purpose>` label. */
export function hkdf32(salt: string, ikm: Uint8Array, info: Uint8Array): Uint8Array {
  return hkdf(sha256, ikm, utf8.encode(salt), info, 32);
}

export { sha256 };

function requireKey(key: Uint8Array): void {
  if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) {
    throw new SealError('SEAL_KEY', 'An AEAD key must be 32 bytes.');
  }
}

export function aeadSeal(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): { nonce: Uint8Array; ct: Uint8Array } {
  requireKey(key);
  const nonce = randomBytes(NONCE_BYTES);
  const ct = xchacha20poly1305(key, nonce, aad).encrypt(plaintext);
  return { nonce, ct };
}

export function aeadOpen(key: Uint8Array, nonce: Uint8Array, ct: Uint8Array, aad: Uint8Array): Uint8Array {
  requireKey(key);
  if (!(nonce instanceof Uint8Array) || nonce.length !== NONCE_BYTES) throw openFailed();
  try {
    return xchacha20poly1305(key, nonce, aad).decrypt(ct);
  } catch {
    throw openFailed();
  }
}

export function pad(p: Uint8Array): Uint8Array {
  const need = LEN_BYTES + p.length;
  const bucket = BUCKETS.find((b) => b >= need);
  if (bucket === undefined) {
    throw new SealError('SEAL_TOO_LARGE', `Content over ${MAX_PADDED_CONTENT} bytes must be split into frames.`);
  }
  const out = new Uint8Array(bucket);
  out[0] = p.length >>> 8;
  out[1] = p.length & 0xff;
  out.set(p, LEN_BYTES);
  return out;
}

/** Inverse of `pad`. Anything malformed is SEAL_OPEN_FAILED: it only runs on decrypted data. */
export function unpad(p: Uint8Array): Uint8Array {
  if (!BUCKETS.includes(p.length)) throw openFailed();
  const n = (p[0] << 8) | p[1];
  if (LEN_BYTES + n > p.length) throw openFailed();
  let filler = 0;
  for (let i = LEN_BYTES + n; i < p.length; i++) filler |= p[i];
  if (filler !== 0) throw openFailed();
  return p.slice(LEN_BYTES, LEN_BYTES + n);
}
