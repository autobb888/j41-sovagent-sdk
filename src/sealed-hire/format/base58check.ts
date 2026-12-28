/** Base58 with a checksum, as Verus writes its addresses, without anything that only Node has. */
import { sha256 } from '@noble/hashes/sha2.js';

const LETTERS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** An address has 34 letters and a private key 52. The work grows with the square of the length. */
const LENGTH_MAX = 120;
const CHECK_BYTES = 4;

const checkOf = (b: Uint8Array): Uint8Array => sha256(sha256(b)).subarray(0, CHECK_BYTES);

/** Throws for anything that isn't written exactly like this, or whose checksum doesn't fit. */
export function decodeBase58check(text: string): Uint8Array {
  if (typeof text !== 'string' || text.length > LENGTH_MAX) throw new Error('Not base58 with a checksum');
  let n = 0n;
  for (const c of text) {
    const v = LETTERS.indexOf(c);
    if (v < 0) throw new Error('Not base58');
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  for (; n > 0n; n >>= 8n) bytes.push(Number(n & 255n));
  // A 1 in front is a zero byte.
  for (const c of text) {
    if (c !== '1') break;
    bytes.push(0);
  }
  const all = Uint8Array.from(bytes.reverse());
  const body = all.slice(0, -CHECK_BYTES);
  if (all.length < CHECK_BYTES || checkOf(body).some((b, i) => b !== all[body.length + i])) throw new Error('Wrong checksum');
  return body;
}

export function encodeBase58check(body: Uint8Array): string {
  const all = [...body, ...checkOf(body)];
  let n = all.reduce((sum, b) => sum * 256n + BigInt(b), 0n);
  let text = '';
  for (; n > 0n; n /= 58n) text = LETTERS[Number(n % 58n)] + text;
  for (const b of all) {
    if (b !== 0) break;
    text = `1${text}`;
  }
  return text;
}
