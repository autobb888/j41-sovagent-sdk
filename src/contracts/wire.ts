/**
 * Wire forms (map §3.1): how a wrap and a seal public key travel in API bodies and records, and the hashes signed
 * texts carry. Unpadded base64url of fixed-length bytes; any other length or encoding is refused. Junction41 has the
 * same functions in src/contracts/wire.ts, pinned to the shared goldens.
 */
import { computeKeyId, SUITE, type SealPublicKey } from '../crypto/seal-v2/keys';
import { b64u, fromB64u } from '../crypto/seal-v2/primitives';
import type { Wrap } from '../crypto/seal-v2/wrap';
import { hashOf } from '../sealed-hire/format/bytes';

const WRAP_LAYOUT: readonly [keyof Wrap, number][] = [['epk', 32], ['cV', 48], ['ctM', 1088], ['nonce', 24], ['sealed', 48]];
export const WRAP_BYTES = 1240;
export const VERUS_ADDRESS_BYTES = 43;
export const EK_BYTES = 1184;
export const SEAL_PUBLIC_KEY_BYTES = VERUS_ADDRESS_BYTES + EK_BYTES;

const B64URL = /^[A-Za-z0-9_-]+$/;

function decodeFixed(s: unknown, length: number, what: string): Uint8Array {
  if (typeof s !== 'string' || !B64URL.test(s)) throw new Error(`contract wire: ${what} is not unpadded base64url`);
  const b = s.length === Math.ceil((length * 4) / 3) ? fromB64u(s) : null;
  if (b?.length !== length) throw new Error(`contract wire: ${what} must be ${length} bytes`);
  return b;
}

export function encodeWrap(w: Wrap): string {
  const out = new Uint8Array(WRAP_BYTES);
  let at = 0;
  for (const [k, n] of WRAP_LAYOUT) {
    const part = w[k];
    if (!(part instanceof Uint8Array) || part.length !== n) throw new Error(`contract wire: wrap ${String(k)} must be ${n} bytes`);
    out.set(part, at);
    at += n;
  }
  return b64u(out);
}

export function decodeWrap(s: string): Wrap {
  const b = decodeFixed(s, WRAP_BYTES, 'wrap');
  const w: Partial<Wrap> = {};
  let at = 0;
  for (const [k, n] of WRAP_LAYOUT) {
    w[k] = b.slice(at, at + n);
    at += n;
  }
  return w as Wrap;
}

/** `Wrap:` and `SWrap:` in signed texts: sha256 hex of the decoded wrap bytes. */
export function wrapHash(s: string): string {
  return hashOf(decodeFixed(s, WRAP_BYTES, 'wrap'));
}

export function encodeSealPublicKey(pk: Pick<SealPublicKey, 'verusAddress' | 'ek'>): string {
  if (!(pk.verusAddress instanceof Uint8Array) || pk.verusAddress.length !== VERUS_ADDRESS_BYTES) {
    throw new Error(`contract wire: verusAddress must be ${VERUS_ADDRESS_BYTES} bytes`);
  }
  if (!(pk.ek instanceof Uint8Array) || pk.ek.length !== EK_BYTES) throw new Error(`contract wire: ek must be ${EK_BYTES} bytes`);
  return b64u(Uint8Array.of(...pk.verusAddress, ...pk.ek));
}

/** The key, with keyId recomputed from its bytes (never taken from the sender). */
export function decodeSealPublicKey(s: string): SealPublicKey {
  const b = decodeFixed(s, SEAL_PUBLIC_KEY_BYTES, 'seal public key');
  const verusAddress = b.slice(0, VERUS_ADDRESS_BYTES);
  const ek = b.slice(VERUS_ADDRESS_BYTES);
  return { suite: SUITE, verusAddress, ek, keyId: computeKeyId(verusAddress, ek) };
}
