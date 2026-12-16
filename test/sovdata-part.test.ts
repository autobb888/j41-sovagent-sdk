import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { blake2b } from '@noble/hashes/blake2b';
import { chacha20poly1305 } from '@noble/ciphers/chacha';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';
import * as sealV2Errors from '../src/crypto/seal-v2/errors';
import * as sealV2Wrap from '../src/crypto/seal-v2/wrap';
import {
  ByteReader,
  MAX_PART_BYTES,
  MAX_PART_CONTENT,
  PART_HEAD_BYTES,
  PART_TAIL_BYTES,
  SealError,
  compactSize,
  concat,
  equalBytes,
  fromHex,
  isStorablePart,
  isUnsafeEpk,
  keyFitsAddress,
  nodeForm,
  openPart,
  readNodeForm,
  sealPart,
  toHex,
  wrapRawLib,
  type RawVerusLib,
  type VerusLib,
} from '../src/sovdata/index';

const { DataDescriptor } = require('verus-typescript-primitives');
const varint = require('verus-typescript-primitives/dist/utils/varint').default;
const { BN } = require('bn.js');

const SELLER = new Uint8Array(20).fill(2);
const BUYER = new Uint8Array(20).fill(3);
const SALT = Uint8Array.from({ length: 32 }, (_, i) => i);
const KEY = '08a2ebb2c55f83a8e2a426a53320ed4d42124f4d';

/** The keys of one sale: the sale number is the encryption index. */
const sale = (lib: VerusLib, n: number) => lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), SELLER, BUYER, n);
const random = (n: number) => new Uint8Array(randomBytes(n));
const bytes = (...b: number[]) => Uint8Array.from(b);
const refuses = (fn: () => unknown, code: string, what = '') =>
  assert.throws(fn, (e) => e instanceof SealError && e.code === code, `${what}: expected ${code}`);

/** A library that must not be reached. */
const untouched: VerusLib = {
  zGetEncryptionAddress: () => assert.fail('the library was called'),
  encryptData: () => assert.fail('the library was called'),
  decryptData: () => assert.fail('the library was called'),
};

/** Put a part together by hand: version, flags, then each field with its compact-size length. */
const partOf = (flags: number, ...fields: Uint8Array[]) =>
  concat(bytes(1, flags), ...fields.flatMap((f) => [compactSize(f.length), f]));

test('a part opens to the same bytes', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  for (const n of [0, 1, 252, 253, 65535, 65536, 1048576]) {
    const content = random(n);
    const out = openPart(lib, key.ivk, sealPart(lib, key.address, content));
    assert.ok(equalBytes(out, content), `${n} bytes`);
    // The content stands alone: a worker that hands over `out.buffer` hands over nothing else.
    assert.equal(out.buffer.byteLength, n);
  }
});

test('a part is the exact form the node reads', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const content = new TextEncoder().encode('{"id":1,"kind":"fuji"}');
  assert.equal(content.length, 22);

  const form = nodeForm(content, SALT);
  assert.equal(
    toHex(form),
    '08a2ebb2c55f83a8e2a426a53320ed4d42124f4d' + '01' + '3a' +
      '0102' + '16' + '7b226964223a312c226b696e64223a2266756a69227d' +
      '20' + '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  );

  const part = sealPart(lib, key.address, content, SALT);
  assert.deepEqual([part[0], part[1]], [1, 5]);
  const n = part[2];
  assert.equal(n, form.length + 16, 'the ciphertext is the form plus a 16-byte tag');
  const ciphertext = part.slice(3, 3 + n);
  assert.equal(part[3 + n], 32);
  const header = part.slice(4 + n);
  assert.equal(header.length, 32, '32 bytes of header and nothing after them');
  assert.deepEqual(lib.decryptData(key.ivk, header, ciphertext), form);

  // Verus's own reader agrees, for a part and for the descriptor inside the form.
  const dd = new DataDescriptor();
  assert.equal(dd.fromBuffer(Buffer.from(part)), part.length);
  assert.deepEqual([dd.version.toNumber(), dd.flags.toNumber()], [1, 5]);
  assert.deepEqual([toHex(dd.objectdata), toHex(dd.epk)], [toHex(ciphertext), toHex(header)]);
  const inner = new DataDescriptor();
  assert.equal(inner.fromBuffer(Buffer.from(form.slice(22))), form.length - 22);
  assert.deepEqual([toHex(inner.objectdata), toHex(inner.salt)], [toHex(content), toHex(SALT)]);
});

test('the salt is 32 fresh random bytes unless one is given', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const salts = [1, 2].map(() => {
    const r = new ByteReader(sealPart(lib, key.address, bytes(9)));
    r.varint();
    r.varint();
    const ciphertext = r.slice();
    return toHex(lib.decryptData(key.ivk, r.slice(), ciphertext).slice(-32));
  });
  assert.notEqual(salts[0], salts[1]);
  assert.ok(!salts.includes('00'.repeat(32)));
  refuses(() => nodeForm(bytes(9), new Uint8Array(31)), 'SEAL_WIRE', 'a 31-byte salt');
  refuses(() => nodeForm('abc' as never, SALT), 'SEAL_WIRE', 'a string');
});

test("another sale's key does not open it", async () => {
  const lib = await sharedVerusLib();
  const part = sealPart(lib, sale(lib, 1).address, random(100));
  refuses(() => openPart(lib, sale(lib, 2).ivk, part), 'SEAL_OPEN_FAILED', 'sale 2');
  const changed = part.slice();
  changed[10] ^= 1;
  refuses(() => openPart(lib, sale(lib, 1).ivk, changed), 'SEAL_OPEN_FAILED', 'one changed byte');
});

test('openPart refuses: cut short, bytes after the end, flags 7, flags 13 (a key inside), an unsafe header, an empty input', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const part = sealPart(lib, key.address, bytes(1, 2, 3), SALT);
  const r = new ByteReader(part);
  r.varint();
  r.varint();
  const ciphertext = r.slice();
  const header = r.slice();
  assert.deepEqual(openPart(lib, key.ivk, partOf(5, ciphertext, header)), bytes(1, 2, 3));

  // None of these reaches the library.
  const wire = (p: Uint8Array, what: string) => refuses(() => openPart(untouched, key.ivk, p), 'SEAL_WIRE', what);
  for (let n = 0; n < part.length; n++) wire(part.slice(0, n), `cut to ${n} bytes`);
  wire(concat(part, bytes(0)), 'a byte after the end');
  wire(partOf(7, ciphertext, SALT, header), 'flags 7');
  wire(partOf(13, ciphertext, header, key.ivk), 'flags 13');
  wire(partOf(1, ciphertext, header), 'flags 1');
  wire(concat(bytes(2), part.slice(1)), 'version 2');
  wire(partOf(5, ciphertext, header.slice(0, 31)), 'a 31-byte header');
  wire(partOf(5, ciphertext, concat(header, bytes(0))), 'a 33-byte header');
});

test('openPart refuses a forged part that the library would open under any key', async () => {
  const lib = await sharedVerusLib();
  const anyKey = sale(lib, 99).ivk;
  // A small-order header makes the shared secret the identity point, so the sender needs no address.
  const header = new Uint8Array(32);
  const identity = bytes(1, ...new Uint8Array(31));
  const secret = blake2b(concat(identity, header), { dkLen: 32, personalization: new TextEncoder().encode('Zcash_SaplingKDF') });
  const form = nodeForm(bytes(6, 6, 6), SALT);
  const ciphertext = chacha20poly1305(secret, new Uint8Array(12)).encrypt(form);
  assert.deepEqual(lib.decryptData(anyKey, header, ciphertext), form, 'the library opens it');
  refuses(() => openPart(lib, anyKey, partOf(5, ciphertext, header)), 'SEAL_EPK');
});

test('a part that is streamed to a disk is judged by its size and its ends as openPart judges the whole', () => {
  const header = bytes(9, ...new Uint8Array(31));
  const storable = (p: Uint8Array) => isStorablePart(p.length, p.subarray(0, PART_HEAD_BYTES), p.subarray(Math.max(0, p.length - PART_TAIL_BYTES)));
  /** Has it the form of a part, whatever is in it? */
  const hasForm = (p: Uint8Array) => {
    let asked = false;
    const lib = { ...untouched, decryptData: () => { asked = true; throw new Error('no key'); } };
    assert.throws(() => openPart(lib, new Uint8Array(32), p), SealError);
    return asked;
  };
  const check = (p: Uint8Array, expected: boolean, what: string) =>
    assert.deepEqual([hasForm(p), storable(p)], [expected, expected], what);

  for (const n of [1, 2, 251, 252, 253, 254, 255, 256, 65534, 65535, 65536, 65537, MAX_PART_CONTENT + 82]) {
    const part = partOf(5, new Uint8Array(n), header);
    check(part, true, `${n} bytes of ciphertext`);
    check(concat(part, bytes(0)), false, `${n}, a byte after the end`);
    check(part.slice(0, -1), false, `${n}, cut by a byte`);
    check(concat(bytes(2), part.slice(1)), false, `${n}, version 2`);
    check(partOf(7, new Uint8Array(n), header), false, `${n}, flags 7`);
    check(partOf(5, new Uint8Array(n), header.slice(1)), false, `${n}, a 31-byte header`);
    // The header's own length says 31, and everything else fits.
    check(concat(part.slice(0, -33), bytes(31), header), false, `${n}, the header names another length`);
    // A longer form of the same length, where there is one.
    if (n < 253) check(concat(bytes(1, 5, 253, n, 0), new Uint8Array(n), bytes(32), header), false, `${n}, its length written long`);
    check(partOf(5, new Uint8Array(n), new Uint8Array(32)), false, `${n}, a header that opens under any key`);
  }
  assert.equal(partOf(5, new Uint8Array(MAX_PART_CONTENT + 82), header).length, MAX_PART_BYTES);
  check(partOf(5, new Uint8Array(MAX_PART_CONTENT + 83), header), false, 'a byte too large');
  for (let n = 0; n < 40; n++) check(new Uint8Array(n).fill(32), false, `${n} bytes of 32`);

  // Ends that aren't what they are said to be, or a size that is no size.
  const part = partOf(5, new Uint8Array(500), header);
  const [head, tail] = [part.subarray(0, PART_HEAD_BYTES), part.subarray(-PART_TAIL_BYTES)];
  assert.equal(isStorablePart(part.length, head, tail), true);
  assert.equal(isStorablePart(part.length, head.subarray(0, 4), tail), false, 'a short head');
  assert.equal(isStorablePart(part.length, head, tail.subarray(1)), false, 'a short tail');
  assert.equal(isStorablePart(part.length, head, concat(bytes(32), tail)), false, 'a long tail');
  for (const size of [NaN, -1, 0, 536.5, Infinity]) assert.equal(isStorablePart(size, head, tail), false, `size ${size}`);
});

test('a part that opens to anything but the node form is refused', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const raw = lib.encryptData(key.address, bytes(1, 2, 3));
  refuses(() => openPart(lib, key.ivk, partOf(5, raw.objectdata, raw.epk)), 'SEAL_WIRE', 'no form');

  const form = nodeForm(bytes(1, 2, 3), SALT);
  assert.deepEqual(readNodeForm(form), bytes(1, 2, 3));
  for (let n = 0; n < form.length; n++) refuses(() => readNodeForm(form.slice(0, n)), 'SEAL_WIRE', `cut to ${n} bytes`);
  const wrapped = (dd: Uint8Array, version = 1, k = KEY) => concat(fromHex(k), bytes(version), compactSize(dd.length), dd);
  const dd = form.slice(22);
  assert.deepEqual(wrapped(dd), form);
  const wire = (p: Uint8Array, what: string) => refuses(() => readNodeForm(p), 'SEAL_WIRE', what);
  wire(concat(form, bytes(0)), 'a byte after the end');
  wire(wrapped(concat(dd, bytes(0))), 'a byte after the inner descriptor');
  wire(wrapped(dd, 1, KEY.replace('08', '09')), 'another key');
  wire(wrapped(dd, 2), 'version 2');
  wire(wrapped(concat(bytes(2), dd.slice(1))), 'inner version 2');
  wire(wrapped(concat(bytes(1, 0), dd.slice(2))), 'inner flags 0');
  wire(wrapped(concat(bytes(1, 2, 3, 1, 2, 3, 31), SALT.slice(1))), 'a 31-byte salt');
});

test('more than 16 MB of content is refused before sealing', async () => {
  assert.equal(MAX_PART_CONTENT, 16777216);
  refuses(() => sealPart(untouched, new Uint8Array(43), new Uint8Array(MAX_PART_CONTENT + 1)), 'SEAL_TOO_LARGE');
  // The limit itself seals and opens; a part one byte longer is refused unread.
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const part = sealPart(lib, key.address, new Uint8Array(MAX_PART_CONTENT).fill(1));
  assert.equal(openPart(lib, key.ivk, part).length, MAX_PART_CONTENT);
  refuses(() => openPart(untouched, key.ivk, concat(part, bytes(0))), 'SEAL_TOO_LARGE');
});

test('keyFitsAddress: true for its own key, false for another, false (no throw) for an address the library refuses', async () => {
  const lib = await sharedVerusLib();
  const key = sale(lib, 1);
  const other = sale(lib, 2);
  assert.equal(keyFitsAddress(lib, key.address, key.ivk), true);
  assert.equal(keyFitsAddress(lib, key.address, other.ivk), false);
  assert.equal(keyFitsAddress(lib, other.address, key.ivk), false);
  assert.equal(keyFitsAddress(lib, key.address.slice(0, 42), key.ivk), false);
  assert.equal(keyFitsAddress(lib, new Uint8Array(43), key.ivk), false);
  assert.equal(keyFitsAddress(lib, key.address, new Uint8Array(0)), false);
  // A library that opens to something else is not a match.
  const liar: VerusLib = { ...lib, decryptData: () => new Uint8Array(32) };
  assert.equal(keyFitsAddress(liar, key.address, key.ivk), false);
});

test('an address or key that is not bytes of the right length is refused before the library sees it', () => {
  // The library walks whatever claims a length: this one would keep it busy for minutes.
  const endless = { length: 2 ** 31 };
  // keyFitsAddress turns every throw into false, so this library says yes to whatever reaches it.
  const agrees: VerusLib = { ...untouched, encryptData: (_a, data) => ({ epk: data, objectdata: data }), decryptData: (_i, _e, data) => data };
  assert.equal(keyFitsAddress(agrees, new Uint8Array(43), new Uint8Array(32)), true);
  const part = partOf(5, new Uint8Array(16), new Uint8Array(32).fill(9));
  const addresses = [endless, undefined, null, 'ab', new Array(43).fill(1), new ArrayBuffer(43), new Uint8Array(42), new Uint8Array(44)];
  const keys = [endless, undefined, null, 'ab', new Array(32).fill(1), new ArrayBuffer(32), new Uint8Array(31), new Uint8Array(33)];
  for (const [i, address] of addresses.entries()) {
    refuses(() => sealPart(untouched, address as never, bytes(1)), 'SEAL_KEY', `address ${i}`);
    assert.equal(keyFitsAddress(agrees, address as never, new Uint8Array(32)), false, `address ${i}`);
  }
  for (const [i, key] of keys.entries()) {
    refuses(() => openPart(untouched, key as never, part), 'SEAL_KEY', `key ${i}`);
    assert.equal(keyFitsAddress(agrees, new Uint8Array(43), key as never), false, `key ${i}`);
  }
});

test('compact sizes: written and read at every width, and only in their shortest form', () => {
  for (const [n, hex] of [
    [0, '00'], [252, 'fc'], [253, 'fdfd00'], [65535, 'fdffff'], [65536, 'fe00000100'], [0xffffffff, 'feffffffff'],
  ] as const) {
    assert.equal(toHex(compactSize(n)), hex);
    const r = new ByteReader(fromHex(hex));
    assert.equal(r.compactSize(), n);
    r.done();
  }
  for (const n of [-1, 1.5, NaN, 2 ** 32]) refuses(() => compactSize(n), 'SEAL_WIRE', `write ${n}`);
  const read = (hex: string) => refuses(() => new ByteReader(fromHex(hex)).compactSize(), 'SEAL_WIRE', hex);
  // The last is 65536 in nine bytes; its first four alone would read as a good 4-byte size.
  ['fdfc00', 'feffff0000', 'ff0000000001000000', 'ff0000010000000000'].forEach(read);
  ['', 'fd', 'fdff', 'fe000001'].forEach(read);
});

test('a length field larger than the input is refused before anything is allocated', () => {
  const before = process.memoryUsage().arrayBuffers;
  for (const hex of ['feffffffff', 'feffffff7f00', 'fd00ff0000']) {
    refuses(() => new ByteReader(fromHex(hex)).slice(), 'SEAL_WIRE', hex);
  }
  assert.ok(process.memoryUsage().arrayBuffers - before < 1_000_000);
  const r = new ByteReader(bytes(1, 2, 3));
  r.take(2);
  for (const n of [2, -1, 0.5, NaN]) refuses(() => r.take(n), 'SEAL_WIRE', `take ${n}`);
  refuses(() => r.done(), 'SEAL_WIRE', 'one byte left');
  assert.equal(r.u8(), 3);
  r.done();
  refuses(() => r.u8(), 'SEAL_WIRE', 'at the end');
  for (const x of ['ab', undefined, [1, 2], new ArrayBuffer(2)]) refuses(() => new ByteReader(x as never), 'SEAL_WIRE', String(x));
});

test('varints read as Verus writes them; one past 2^53 is refused', () => {
  for (const n of [0, 1, 5, 127, 128, 255, 16511, 16512, 2 ** 31, 2 ** 53 - 1]) {
    const r = new ByteReader(varint.encode(new BN(String(n))).buffer);
    assert.equal(r.varint(), n);
    r.done();
  }
  refuses(() => new ByteReader(varint.encode(new BN('9007199254740992')).buffer).varint(), 'SEAL_WIRE', '2^53');
  refuses(() => new ByteReader(concat(new Uint8Array(1000).fill(0x80), bytes(0))).varint(), 'SEAL_WIRE', 'a thousand bytes');
  refuses(() => new ByteReader(bytes(0x81)).varint(), 'SEAL_WIRE', 'cut short');
});

test('hex is strict, and what a reader hands out is its own copy', () => {
  assert.equal(toHex(bytes(0, 15, 255)), '000fff');
  assert.deepEqual(fromHex('000FfF'), bytes(0, 15, 255));
  for (const s of ['0', '0g', ' 00', '0x00', '+1', '00\n']) refuses(() => fromHex(s), 'SEAL_WIRE', JSON.stringify(s));
  assert.equal(equalBytes(bytes(1, 2), bytes(1, 2)), true);
  assert.equal(equalBytes(bytes(1, 2), bytes(1, 3)), false);
  assert.equal(equalBytes(bytes(1, 2), bytes(1, 2, 0)), false);
  // A Buffer's own slice() is a view; the reader must not pass that on.
  const source = Buffer.from([2, 7, 7]);
  const got = new ByteReader(source).slice();
  source.fill(0);
  assert.deepEqual(got, bytes(7, 7));
});

test('wrapRawLib wipes every key the library hands back, and refuses a symmetric or spending key', () => {
  const given: Record<string, Uint8Array> = { address: new Uint8Array(43).fill(1), ivk: new Uint8Array(32).fill(2), extfvk: new Uint8Array(169).fill(3) };
  const sealed = { ephemeralPublicKey: new Uint8Array(32), encryptedData: new Uint8Array(20), symmetricKey: new Uint8Array(32).fill(4) };
  const raw: RawVerusLib = {
    z_get_encryptionaddress: () => given,
    encrypt_v_data: () => sealed,
    decrypt_v_data: () => new Uint8Array(0),
  };
  const lib = wrapRawLib(() => raw);
  const key = lib.zGetEncryptionAddress(new Uint8Array(32), SELLER, BUYER, 1);
  assert.deepEqual(key, { address: new Uint8Array(43).fill(1), ivk: new Uint8Array(32).fill(2) });
  assert.deepEqual([given.ivk, given.extfvk], [new Uint8Array(32), new Uint8Array(169)]);
  refuses(() => lib.encryptData(key.address, bytes(1)), 'SEAL_LIB', 'a symmetric key');
  assert.deepEqual(sealed.symmetricKey, new Uint8Array(32));
  given.spendingKey = new Uint8Array(169).fill(5);
  refuses(() => lib.zGetEncryptionAddress(new Uint8Array(32), SELLER, BUYER, 1), 'SEAL_SPENDING_KEY', 'a spending key');
  assert.deepEqual(given.spendingKey, new Uint8Array(169));
});

test('seal-v2 uses this folder: one SealError class, one isUnsafeEpk', () => {
  assert.equal(sealV2Errors.SealError, SealError);
  assert.equal(sealV2Wrap.isUnsafeEpk, isUnsafeEpk);
});
