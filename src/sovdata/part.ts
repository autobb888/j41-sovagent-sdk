/**
 * A part: content encrypted to the Verus address made for one sale, as a Verus DataDescriptor.
 *
 *   version 1, flags 5 (encrypted 1 + header 4), ciphertext, header (the 32-byte epk)
 *
 * The plaintext is the form a Verus node itself opens (`nodeForm`): the DataDescriptor key, version 1,
 * then a DataDescriptor of version 1, flags 2 (salt), the content and a 32-byte salt. Versions and flags
 * are varints, and every field has a compact-size length.
 *
 * The readers get a seller's bytes: anything but exactly this form is refused.
 */
import { SealError, openFailed } from './errors.js';
import { ByteReader, compactSize, concat, equalBytes, fromHex } from './bytes.js';
import { isUnsafeEpk } from './epk.js';
import type { VerusLib } from './verus-raw.js';

/** The most content in one part: 16 MB. */
export const MAX_PART_CONTENT = 16777216;

export const DATA_DESCRIPTOR_KEY = fromHex('08a2ebb2c55f83a8e2a426a53320ed4d42124f4d');
const VERSION = 1;
const FLAGS_ENCRYPTED = 5;
const FLAGS_SALTED = 2;
const SALT_BYTES = 32;
const EPK_BYTES = 32;
const ADDRESS_BYTES = 43;
const IVK_BYTES = 32;
/** A part holding MAX_PART_CONTENT: the content, 66 bytes of form, a 16-byte tag and 40 bytes around them. */
export const MAX_PART_BYTES = MAX_PART_CONTENT + 66 + 16 + 40;

/** As much of a part's beginning and end as isStorablePart looks at. */
export const PART_HEAD_BYTES = 7;
export const PART_TAIL_BYTES = 1 + EPK_BYTES;

function randomBytes(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

function tooLarge(): SealError {
  return new SealError('SEAL_TOO_LARGE', `A part holds at most ${MAX_PART_CONTENT} bytes of content.`);
}

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `Part refused: ${what}.`);
}

/** Checked here because the library walks anything that claims a length, for minutes if it claims a large one. */
function requireAddress(address: Uint8Array): void {
  if (!(address instanceof Uint8Array) || address.length !== ADDRESS_BYTES) {
    throw new SealError('SEAL_KEY', 'The Verus address must be 43 bytes.');
  }
}

export function requireViewingKey(ivk: Uint8Array): void {
  if (!(ivk instanceof Uint8Array) || ivk.length !== IVK_BYTES) throw new SealError('SEAL_KEY', 'The viewing key must be 32 bytes.');
}

export function nodeForm(data: Uint8Array, salt: Uint8Array): Uint8Array {
  if (!(data instanceof Uint8Array)) throw wireError('the content must be bytes');
  if (data.length > MAX_PART_CONTENT) throw tooLarge();
  if (!(salt instanceof Uint8Array) || salt.length !== SALT_BYTES) throw wireError('the salt must be 32 bytes');
  const dd = concat(Uint8Array.of(VERSION, FLAGS_SALTED), compactSize(data.length), data, compactSize(SALT_BYTES), salt);
  return concat(DATA_DESCRIPTOR_KEY, Uint8Array.of(VERSION), compactSize(dd.length), dd);
}

/** The content inside a node form. */
export function readNodeForm(plain: Uint8Array): Uint8Array {
  const outer = new ByteReader(plain);
  if (!equalBytes(outer.take(DATA_DESCRIPTOR_KEY.length), DATA_DESCRIPTOR_KEY)) throw wireError('not a DataDescriptor');
  if (outer.varint() !== VERSION) throw wireError('version');
  const inner = new ByteReader(outer.slice());
  outer.done();
  if (inner.varint() !== VERSION) throw wireError('version');
  if (inner.varint() !== FLAGS_SALTED) throw wireError('flags');
  const data = inner.slice();
  if (inner.slice().length !== SALT_BYTES) throw wireError('salt');
  inner.done();
  return data;
}

export function sealPart(lib: VerusLib, address: Uint8Array, content: Uint8Array, salt: Uint8Array = randomBytes(SALT_BYTES)): Uint8Array {
  requireAddress(address);
  const { epk, objectdata } = lib.encryptData(address, nodeForm(content, salt));
  return concat(Uint8Array.of(VERSION, FLAGS_ENCRYPTED), compactSize(objectdata.length), objectdata, compactSize(EPK_BYTES), epk);
}

/**
 * The content of a part. SEAL_WIRE, SEAL_EPK or SEAL_TOO_LARGE: the part isn't one `sealPart` makes.
 * SEAL_OPEN_FAILED: another key, or changed bytes. SEAL_KEY: the key isn't 32 bytes.
 */
export function openPart(lib: VerusLib, ivk: Uint8Array, part: Uint8Array): Uint8Array {
  requireViewingKey(ivk);
  const r = new ByteReader(part);
  if (part.length > MAX_PART_BYTES) throw tooLarge();
  if (r.varint() !== VERSION) throw wireError('version');
  if (r.varint() !== FLAGS_ENCRYPTED) throw wireError('flags');
  const ciphertext = r.slice();
  const epk = r.slice();
  if (epk.length !== EPK_BYTES) throw wireError('header');
  r.done();
  // The library would open a forged part with such a header under any key.
  if (isUnsafeEpk(epk)) throw new SealError('SEAL_EPK', 'Part refused: its header is not safe to open.');
  let plain: Uint8Array;
  try {
    plain = lib.decryptData(ivk, epk, ciphertext);
  } catch {
    throw openFailed();
  }
  return readNodeForm(plain);
}

/**
 * For whoever stores a part and never holds all of it: is it one that openPart would try to open? It has the form of a
 * part, and no header that opens under any key. `head` is its first PART_HEAD_BYTES, `tail` its last PART_TAIL_BYTES.
 */
export function isStorablePart(size: number, head: Uint8Array, tail: Uint8Array): boolean {
  if (!Number.isInteger(size) || size > MAX_PART_BYTES || tail[0] !== EPK_BYTES) return false;
  for (const width of [1, 3, 5]) {
    const ciphertext = size - 2 - width - PART_TAIL_BYTES;
    if (ciphertext < 0 || compactSize(ciphertext).length !== width) continue;
    const start = concat(Uint8Array.of(VERSION, FLAGS_ENCRYPTED), compactSize(ciphertext));
    return equalBytes(head.subarray(0, start.length), start) && !isUnsafeEpk(tail.subarray(1));
  }
  return false;
}

/** Does this viewing key open what is encrypted to this address? False, not an error, for a malformed one. */
export function keyFitsAddress(lib: VerusLib, address: Uint8Array, ivk: Uint8Array): boolean {
  const probe = randomBytes(32);
  try {
    requireAddress(address);
    requireViewingKey(ivk);
    const { epk, objectdata } = lib.encryptData(address, probe);
    return equalBytes(lib.decryptData(ivk, epk, objectdata), probe);
  } catch {
    return false;
  }
}
