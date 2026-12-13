/**
 * j41-seal-v2 frame wire format: one canonical JSON line,
 * {"h":<canonical header>,"n":<nonce>,"c":<ciphertext>,"s":<signature>}, all bytes base64url.
 *
 * decodeFrame refuses anything that isn't exactly what encodeFrame would produce: unknown or
 * duplicate fields, whitespace, other key orders, padded or non-canonical base64, wrong lengths.
 * It runs before any crypto.
 */
import { SealError } from './errors';
import { b64u, fromB64u } from './primitives';
import { checkFrameShape, checkHeader, headerBytes, type Frame } from './frame';

export { b64u, fromB64u };

/** A 16 KB bucket frame is about 22 KB on the wire; anything longer is refused unread. */
export const MAX_WIRE_CHARS = 32768;
const TOP_KEYS = ['h', 'n', 'c', 's'];
const utf8 = new TextDecoder();

export function encodeFrame(f: Frame): string {
  return `{"h":${utf8.decode(headerBytes(f.header))},"n":"${b64u(f.nonce)}","c":"${b64u(f.ct)}","s":"${b64u(f.sig)}"}`;
}

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `Frame refused: ${what}.`);
}

export function decodeFrame(s: string): Frame {
  if (typeof s !== 'string' || s.length > MAX_WIRE_CHARS) throw wireError('size');
  let obj: unknown;
  try {
    obj = JSON.parse(s);
  } catch {
    throw wireError('not JSON');
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw wireError('not an object');
  const o = obj as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== TOP_KEYS.length || !TOP_KEYS.every((k) => keys.includes(k))) throw wireError('fields');
  const header = checkHeader(o.h);
  const nonce = typeof o.n === 'string' ? fromB64u(o.n) : null;
  const ct = typeof o.c === 'string' ? fromB64u(o.c) : null;
  const sig = typeof o.s === 'string' ? fromB64u(o.s) : null;
  if (!nonce || !ct || !sig) throw wireError('base64url');
  const frame: Frame = { header, nonce, ct, sig };
  checkFrameShape(frame);
  if (encodeFrame(frame) !== s) throw wireError('not canonical');
  return frame;
}
