/**
 * How a sealed file is built, and the opening of one that comes piece after piece: files.ts has the description. SovGuard's
 * copy has this file and not that one.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { fixedB64u, sha256, toHex, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { TAG_BYTES } from './format/packet.js';
import { HIRE_FILE_MAX, isFileKey, type HireFileKey } from './manifest';

export const PIECE = 65536;
const MIB = 1048576;
const SMALLEST = 1024;
export const START = Uint8Array.of(0x4a, 0x34, 0x31, 0x46, 2);
export const PREFIX_BYTES = 19;
export const HEAD_BYTES = START.length + PREFIX_BYTES;
const MARK = utf8('j41/v2/file');

export function filledSize(size: number): number {
  if (size > MIB) return Math.ceil(size / MIB) * MIB;
  let step = SMALLEST;
  while (step < size) step *= 2;
  return step;
}

/** How many bytes a file of this size has once it is sealed. */
export function sealedFileSize(size: number): number {
  if (!Number.isInteger(size) || size < 0) throw new SealedHireError('HIRE_VALUE', 'size');
  if (size > HIRE_FILE_MAX) throw new SealedHireError('HIRE_FILE_TOO_LARGE');
  const filled = filledSize(size);
  return HEAD_BYTES + filled + TAG_BYTES * Math.ceil(filled / PIECE);
}

export function cipher(key: Uint8Array, prefix: Uint8Array, i: number, last: boolean) {
  const nonce = new Uint8Array(24);
  nonce.set(prefix);
  new DataView(nonce.buffer).setUint32(PREFIX_BYTES, i, false);
  nonce[23] = last ? 1 : 0;
  return xchacha20poly1305(key, nonce, MARK);
}

export function bytesOf(piece: unknown): Uint8Array {
  if (!(piece instanceof Uint8Array)) throw new SealedHireError('HIRE_VALUE', 'source');
  return piece;
}

/**
 * Opens a sealed file as its bytes come. What `push` gives may only be used once `end` has run without an error: before that
 * nobody knows whether the file is whole and the one that was sent. Both have to be read to their end (for…of).
 */
export class FileOpener {
  readonly #key: Uint8Array;
  readonly #hashWanted: string;
  readonly #total: number;
  readonly #filled: number;
  readonly #count: number;
  readonly #hash = sha256.create();
  readonly #buffer = new Uint8Array(PIECE + TAG_BYTES);
  #prefix: Uint8Array | null = null;
  #need = HEAD_BYTES;
  #at = 0;
  #i = 0;
  #read = 0;
  #left: number;
  /** The last piece that was opened. It is given once the next one opened too, or the end was checked. */
  #held: Uint8Array | null = null;

  constructor(file: HireFileKey) {
    if (!isFileKey(file)) throw new SealedHireError('HIRE_VALUE', 'file');
    this.#key = fixedB64u(file.key, 32)!;
    this.#hashWanted = file.hash;
    this.#total = sealedFileSize(file.size);
    this.#filled = filledSize(file.size);
    this.#count = Math.ceil(this.#filled / PIECE);
    this.#left = file.size;
  }

  *push(some: Uint8Array): Generator<Uint8Array> {
    this.#read += bytesOf(some).length;
    if (this.#read > this.#total) throw new SealedHireError('HIRE_FILE_CHANGED');
    this.#hash.update(some);
    for (let from = 0; from < some.length;) {
      const n = Math.min(this.#need - this.#at, some.length - from);
      this.#buffer.set(some.subarray(from, from + n), this.#at);
      this.#at += n;
      from += n;
      if (this.#at < this.#need) break;
      if (!this.#prefix) {
        if (START.some((b, j) => b !== this.#buffer[j])) throw new SealedHireError('HIRE_FILE_CHANGED');
        this.#prefix = this.#buffer.slice(START.length, HEAD_BYTES);
      } else {
        const content = this.openPiece(this.#prefix);
        if (content.length) {
          if (this.#held) yield this.#held;
          this.#held = content;
        }
      }
      this.#at = 0;
      this.#need = Math.min(PIECE, this.#filled - this.#i * PIECE) + TAG_BYTES;
    }
  }

  *end(): Generator<Uint8Array> {
    if (this.#read < this.#total) throw new SealedHireError('HIRE_FILE_INCOMPLETE');
    if (toHex(this.#hash.digest()) !== this.#hashWanted) throw new SealedHireError('HIRE_FILE_CHANGED');
    if (this.#held) yield this.#held;
  }

  private openPiece(prefix: Uint8Array): Uint8Array {
    let plain: Uint8Array;
    try {
      plain = cipher(this.#key, prefix, this.#i, this.#i === this.#count - 1).decrypt(this.#buffer.subarray(0, this.#at));
    } catch {
      throw new SealedHireError('HIRE_FILE_CHANGED');
    }
    this.#i++;
    const content = plain.subarray(0, Math.min(this.#left, plain.length));
    if (plain.subarray(content.length).some((b) => b !== 0)) throw new SealedHireError('HIRE_FILE_CHANGED');
    this.#left -= content.length;
    return content;
  }
}
