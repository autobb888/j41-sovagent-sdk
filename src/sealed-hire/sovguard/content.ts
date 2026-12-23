/**
 * What SovGuard looks at: words, as a JSON list of texts, or the bytes of a file. It is sealed under a key that comes from the
 * question's own (question.ts), and goes in pieces of 1 MiB. Words are never more than one piece.
 *
 * Behind it come zeros, up to the steps of the other sealed things: 256, 1,024, 4,096 and 16,384 bytes, then those of a file
 * (filled.ts). Its true size and its SHA-256 stand in the question.
 *
 * A piece is XChaCha20-Poly1305 with its number as the nonce. That is safe because each question has a new key, and because
 * of it no piece can be moved, repeated, or taken over from another question.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { BUCKETS } from '../../crypto/seal-v2/primitives';
import { filledSize } from '../filled';
import { fromUtf8, utf8 } from '../format/bytes.js';

export const SOVGUARD_PIECE = 1_048_576;
/** With each piece. */
export const PIECE_TAG_BYTES = 16;
/** An order, a message or a delivery is a few texts, for example the words and a breakdown. */
const WORDS_MOST = 20;

export const filledContent = (size: number): number => BUCKETS.find((b) => b >= size) ?? filledSize(size);

const cipher = (keys: { content: Uint8Array }, n: number) => {
  const nonce = new Uint8Array(24);
  new DataView(nonce.buffer).setUint32(20, n, false);
  return xchacha20poly1305(keys.content, nonce);
};

/** Each number only once for a question. */
export const sealPiece = (keys: { content: Uint8Array }, n: number, bytes: Uint8Array): Uint8Array => cipher(keys, n).encrypt(bytes);

/** Null: it isn't piece `n` of this question, or somebody changed it. */
export function openPiece(keys: { content: Uint8Array }, n: number, sealed: Uint8Array): Uint8Array | null {
  try {
    return cipher(keys, n).decrypt(sealed);
  } catch {
    return null;
  }
}

export const isWords = (v: unknown): v is readonly string[] => Array.isArray(v) && v.length > 0 && v.length <= WORDS_MOST && v.every((s) => typeof s === 'string');
export const wordsBytes = (words: readonly string[]): Uint8Array => utf8(JSON.stringify(words));

export function readWords(bytes: Uint8Array): readonly string[] | null {
  const text = fromUtf8(bytes);
  try {
    const words = JSON.parse(text!);
    return isWords(words) && JSON.stringify(words) === text ? words : null;
  } catch {
    return null;
  }
}
