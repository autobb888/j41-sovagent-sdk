/**
 * The proof that comes with bought rows, as bytes:
 *
 *   version 1, content salt (32), rows in the edition,
 *   count, that many row numbers, a salt (32) for each,
 *   count, that many hashes (32)
 *
 * Counts and row numbers are 4 bytes, little-endian. The rows are in the order of the answer, which is also the order of
 * the lines. "Rows in the edition" is 0 if the edition has no row root, and then there are no salts, and the second
 * count is 0.
 *
 * This is only the form. What the numbers claim is checked by rootFromRows, which takes the rows sorted.
 */
import { ByteReader } from './bytes.js';
import { SealError } from './errors.js';

export interface RowProof {
  /** Hashed together with the content to make its fingerprint. */
  contentSalt: Uint8Array;
  rowsInEdition: number;
  /** The rows' numbers in the edition, from 0, in the order of the answer. */
  indexes: number[];
  /** One for each row, in the same order. */
  salts: Uint8Array[];
  hashes: Uint8Array[];
}

const VERSION = 1;
const HASH_BYTES = 32;

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `Row proof refused: ${what}.`);
}

/** How long a proof is. The shortest one for so many rows has no salts and no hashes. */
export function proofSize(rows: number, salts = 0, hashes = 0): number {
  return 1 + 4 * (3 + rows) + HASH_BYTES * (1 + salts + hashes);
}

/** Throws SEAL_WIRE for anything that decodeProof would not read back as it is. */
export function encodeProof({ contentSalt, rowsInEdition, indexes, salts, hashes }: RowProof): Uint8Array {
  if (salts.length !== (rowsInEdition === 0 ? 0 : indexes.length)) throw wireError('not one salt for each row');
  if (rowsInEdition === 0 && hashes.length > 0) throw wireError('hashes without a row root');
  const out = new Uint8Array(proofSize(indexes.length, salts.length, hashes.length));
  const view = new DataView(out.buffer);
  let at = 0;
  const putNumber = (n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw wireError('a number out of range');
    view.setUint32(at, n, true);
    at += 4;
  };
  const putHash = (b: Uint8Array) => {
    if (!(b instanceof Uint8Array) || b.length !== HASH_BYTES) throw wireError('a salt or hash that is not 32 bytes');
    out.set(b, at);
    at += HASH_BYTES;
  };
  out[at++] = VERSION;
  putHash(contentSalt);
  putNumber(rowsInEdition);
  putNumber(indexes.length);
  // for-of, because forEach passes over the holes of a list and would leave zeros there.
  for (const i of indexes) putNumber(i);
  for (const salt of salts) putHash(salt);
  putNumber(hashes.length);
  for (const x of hashes) putHash(x);
  return out;
}

function splitHashes(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let at = 0; at < b.length; at += HASH_BYTES) out.push(b.subarray(at, at + HASH_BYTES));
  return out;
}

/** Throws SEAL_WIRE for anything but exactly this form. Every count is held against the bytes that are left before it is used. */
export function decodeProof(bytes: Uint8Array): RowProof {
  const r = new ByteReader(bytes);
  if (r.u8() !== VERSION) throw wireError('version');
  const contentSalt = r.take(HASH_BYTES);
  const rowsInEdition = r.u32();
  const count = r.u32();
  const numbers = new ByteReader(r.take(count * 4));
  const indexes = Array.from({ length: count }, () => numbers.u32());
  const salts = splitHashes(r.take(rowsInEdition === 0 ? 0 : count * HASH_BYTES));
  const hashCount = r.u32();
  if (rowsInEdition === 0 && hashCount > 0) throw wireError('hashes without a row root');
  const hashes = splitHashes(r.take(hashCount * HASH_BYTES));
  r.done();
  return { contentSalt, rowsInEdition, indexes, salts, hashes };
}
