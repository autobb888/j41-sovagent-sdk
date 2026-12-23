/** Bytes, text and hashes, without anything that only Node has. */
import { sha256 } from '@noble/hashes/sha2.js';

export { sha256 };

const encoder = new TextEncoder();
/** `ignoreBOM` keeps a mark at the start as it is: a text that is read must give the same bytes again. */
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export const utf8 = (s: string): Uint8Array => encoder.encode(s);

/** The text, or null when the bytes aren't UTF-8. */
export function fromUtf8(b: Uint8Array): string | null {
  try {
    return decoder.decode(b);
  } catch {
    return null;
  }
}

export function toHex(b: Uint8Array): string {
  let out = '';
  for (const x of b) out += x.toString(16).padStart(2, '0');
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Each part after its length (4 bytes, big-endian), so that no two lists of parts give the same bytes. */
export function lp(...parts: Uint8Array[]): Uint8Array {
  return concat(...parts.flatMap((p) => [Uint8Array.of(p.length >>> 24, (p.length >>> 16) & 255, (p.length >>> 8) & 255, p.length & 255), p]));
}

export const hashOf = (...parts: Uint8Array[]): string => toHex(sha256(concat(...parts)));

/** In the same time, whatever differs. */
export function equalText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const HEX64 = /^[0-9a-f]{64}$/;
export const isHash = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);

const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding. */
export function b64u(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i;
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64U[n >> 18] + B64U[(n >> 12) & 63] + (left > 1 ? B64U[(n >> 6) & 63] : '') + (left > 2 ? B64U[n & 63] : '');
  }
  return out;
}

const VALUE_OF = new Map([...B64U].map((c, i) => [c.charCodeAt(0), i]));

/** The bytes of a base64url text, or null: another alphabet, padding, or a text that these bytes wouldn't give. */
export function fromB64u(s: unknown): Uint8Array | null {
  if (typeof s !== 'string' || s.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let left = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < s.length; i++) {
    const v = VALUE_OF.get(s.charCodeAt(i));
    if (v === undefined) return null;
    left = ((left << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (left >> bits) & 255;
    }
  }
  return (left & ((1 << bits) - 1)) === 0 ? out : null;
}

/** As fromB64u, for a value of exactly `length` bytes. */
export function fixedB64u(s: unknown, length: number): Uint8Array | null {
  const b = typeof s === 'string' && s.length === Math.ceil((length * 4) / 3) ? fromB64u(s) : null;
  return b && b.length === length ? b : null;
}
