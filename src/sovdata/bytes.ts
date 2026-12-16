/**
 * Byte helpers without Node's Buffer, and a reader for bytes somebody else wrote. The reader refuses
 * anything it can't read whole: each length is checked against what is left before bytes are copied.
 */
import { SealError } from './errors.js';

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `Data refused: ${what}.`);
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

export function toHex(b: Uint8Array): string {
  let out = '';
  for (const x of b) out += x.toString(16).padStart(2, '0');
  return out;
}

export function fromHex(s: string): Uint8Array {
  if (typeof s !== 'string' || s.length % 2 !== 0 || /[^0-9a-fA-F]/.test(s)) throw wireError('not hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** Bitcoin's compact size: 1 byte below 253, else a marker and 2 or 4 bytes, little-endian. */
export function compactSize(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw wireError('a length out of range');
  if (n < 253) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(253, n & 0xff, n >>> 8);
  return Uint8Array.of(254, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24);
}

export class ByteReader {
  private readonly b: Uint8Array;
  private at = 0;

  constructor(b: Uint8Array) {
    if (!(b instanceof Uint8Array)) throw wireError('not bytes');
    // A plain view: a Buffer's own slice() would share memory instead of copying.
    this.b = new Uint8Array(b.buffer, b.byteOffset, b.length);
  }

  /** The next n bytes, as a copy. */
  take(n: number): Uint8Array {
    if (!Number.isInteger(n) || n < 0 || n > this.b.length - this.at) throw wireError('cut short');
    const out = this.b.slice(this.at, this.at + n);
    this.at += n;
    return out;
  }

  u8(): number {
    return this.take(1)[0];
  }

  /** 4 bytes, little-endian. */
  u32(): number {
    const b = this.take(4);
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  /** A compact size in its shortest form. The 9-byte form is refused: nothing here is that long. */
  compactSize(): number {
    const first = this.u8();
    if (first < 253) return first;
    if (first === 255) throw wireError('a length out of range');
    const b = this.take(first === 253 ? 2 : 4);
    let n = 0;
    for (let i = b.length - 1; i >= 0; i--) n = n * 256 + b[i];
    if (n < (first === 253 ? 253 : 0x10000)) throw wireError('a length not in its shortest form');
    return n;
  }

  /** Verus's VARINT: 7 bits a byte, most significant first, each continued byte adding one. */
  varint(): number {
    let n = 0;
    for (;;) {
      const c = this.u8();
      n = n * 128 + (c & 0x7f);
      if (c & 0x80) n += 1;
      if (n > Number.MAX_SAFE_INTEGER) throw wireError('a number out of range');
      if (!(c & 0x80)) return n;
    }
  }

  /** A compact size, then that many bytes. */
  slice(): Uint8Array {
    return this.take(this.compactSize());
  }

  /** Throws unless every byte was read. */
  done(): void {
    if (this.at !== this.b.length) throw wireError('bytes after the end');
  }
}
