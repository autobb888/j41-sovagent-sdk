/**
 * A phone wallet's answer to a key request: the key of one sale, encrypted to a one-time address.
 *
 * Opened, it is Verus's AppEncryptionResponseDetails:
 *
 *   flags (varint), the request id if flag 1, the viewing key (32), the extended viewing key (169),
 *   the address (43), a spending key (169) if flag 2
 *
 * either bare or as the data of a DataDescriptor, which then has its 20-byte key, version 1 and a length in
 * front. By its code, Verus Mobile v1.1.1 always sends the second form, wrapped. The bare one is read too, and
 * `wrapped` says which it was.
 *
 * The bytes are a stranger's: anything but exactly one of these forms is refused. No message here quotes them,
 * because a misplaced field could be a key.
 */
import { SealError, openFailed } from './errors.js';
import { ByteReader, equalBytes } from './bytes.js';
import { isUnsafeEpk } from './epk.js';
import { DATA_DESCRIPTOR_KEY, keyFitsAddress, requireViewingKey } from './part.js';
import type { VerusLib } from './verus-raw.js';

export interface AppKey {
  address: Uint8Array;
  ivk: Uint8Array;
  /** The 20-byte hash of the request's i-address, or null if the answer names no request. */
  requestId: Uint8Array | null;
  wrapped: boolean;
}

const VERSION = 1;
const ID_BYTES = 20;
const IVK_BYTES = 32;
const EXTFVK_BYTES = 169;
const ADDRESS_BYTES = 43;
const HAS_REQUEST_ID = 1;
const HAS_SPENDING_KEY = 2;
const TYPE_I_ADDRESS = 2;

// A DataDescriptor's flags. The others (1 encrypted, 4 header, 8 viewing key, 16 symmetric key) mean that its data is
// not the plain answer.
const DD_SALT = 2;
const DD_LABEL = 32;
const DD_MIME = 64;
const DD_TYPE_KEY = 128;
const DD_READABLE = DD_SALT | DD_LABEL | DD_MIME | DD_TYPE_KEY;

/** An answer is some 300 bytes, and a descriptor may add a few. */
const MAX_ANSWER_BYTES = 4096;

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `The wallet's answer was refused: ${what}.`);
}

function readRequestId(r: ByteReader): Uint8Array {
  if (r.compactSize() !== VERSION) throw wireError('request id version');
  // A name (type 1) can't be compared with the id we asked under, and we only ever ask under an i-address.
  if (r.compactSize() !== TYPE_I_ADDRESS) throw wireError('the request id is not an i-address');
  return r.take(ID_BYTES);
}

function readDetails(details: Uint8Array): Omit<AppKey, 'wrapped'> {
  const r = new ByteReader(details);
  const flags = r.varint();
  // Compared as a number: `&` sees only the low 32 bits.
  if (flags > (HAS_REQUEST_ID | HAS_SPENDING_KEY)) throw wireError('unknown flags');
  if (flags & HAS_SPENDING_KEY) throw new SealError('SEAL_SPENDING_KEY', 'The wallet sent a spending key; refusing it.');
  const requestId = flags & HAS_REQUEST_ID ? readRequestId(r) : null;
  const keys = r.take(IVK_BYTES + EXTFVK_BYTES + ADDRESS_BYTES);
  try {
    r.done();
    return { address: keys.slice(-ADDRESS_BYTES), ivk: keys.slice(0, IVK_BYTES), requestId };
  } finally {
    keys.fill(0);
  }
}

/** The data of a DataDescriptor. What it says about that data is read, so that nothing is left over, and dropped. */
function readDescriptor(descriptor: Uint8Array): Uint8Array {
  const r = new ByteReader(descriptor);
  if (r.varint() !== VERSION) throw wireError('descriptor version');
  const flags = r.varint();
  if (flags > 255 || flags & ~DD_READABLE) throw wireError('its descriptor is not a plain one');
  if (flags & DD_TYPE_KEY) r.take(ID_BYTES);
  const data = r.slice();
  for (const bit of [DD_LABEL, DD_MIME, DD_SALT]) if (flags & bit) r.slice();
  r.done();
  return data;
}

/** The key in an opened answer. SEAL_SPENDING_KEY: it carries a spending key. SEAL_WIRE: it can't be read whole. */
export function readAppKey(plain: Uint8Array): AppKey {
  const r = new ByteReader(plain);
  // A bare answer starts with its flags, at most 3, so it can't be taken for a descriptor's key.
  if (!equalBytes(plain.subarray(0, DATA_DESCRIPTOR_KEY.length), DATA_DESCRIPTOR_KEY)) {
    return { ...readDetails(plain), wrapped: false };
  }
  r.take(DATA_DESCRIPTOR_KEY.length);
  if (r.varint() !== VERSION) throw wireError('version');
  const copies: Uint8Array[] = [];
  try {
    const descriptor = r.slice();
    copies.push(descriptor);
    r.done();
    const details = readDescriptor(descriptor);
    copies.push(details);
    return { ...readDetails(details), wrapped: true };
  } finally {
    for (const c of copies) c.fill(0);
  }
}

/**
 * Open the wallet's answer and read the key in it. Besides readAppKey's codes:
 * SEAL_EPK or SEAL_TOO_LARGE: not an answer a wallet makes. SEAL_OPEN_FAILED: sealed to another one-time
 * address, or changed on the way. SEAL_KEY: the key doesn't open what is sealed to the address beside it, or
 * `oneTimeIvk` isn't 32 bytes.
 *
 * Whether `requestId` is the request that was sent is for the caller to compare. Nothing here shows who wrote the
 * answer: whoever has the one-time address can seal a key to it. That is the wallet's signature, which Junction41 checks.
 */
export function openWalletAnswer(lib: VerusLib, oneTimeIvk: Uint8Array, answer: { epk: Uint8Array; objectdata: Uint8Array }): AppKey {
  requireViewingKey(oneTimeIvk);
  const epk = answer?.epk;
  const objectdata = answer?.objectdata;
  if (!(objectdata instanceof Uint8Array)) throw wireError('not bytes');
  if (objectdata.length > MAX_ANSWER_BYTES) throw new SealError('SEAL_TOO_LARGE', "The wallet's answer is too long to be one.");
  // The library would open an answer with such a header under any key, so anyone could have written it.
  if (isUnsafeEpk(epk)) throw new SealError('SEAL_EPK', "The wallet's answer was refused: its header is not safe to open.");
  let plain: Uint8Array;
  try {
    plain = lib.decryptData(oneTimeIvk, epk, objectdata);
  } catch {
    throw openFailed();
  }
  if (!(plain instanceof Uint8Array)) throw openFailed();
  let key: AppKey;
  try {
    key = readAppKey(plain);
  } finally {
    plain.fill(0);
  }
  if (!keyFitsAddress(lib, key.address, key.ivk)) {
    throw new SealError('SEAL_KEY', "The key in the wallet's answer does not fit its address.");
  }
  return key;
}
