/**
 * The vectors are in the bytes Verus's own primitives write (scripts/make-wallet-answer-vectors.mjs). Comparisons
 * here go through equalBytes, so that a failing test never prints a key.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';
import {
  SealError,
  compactSize,
  concat,
  equalBytes,
  fromHex,
  openWalletAnswer,
  readAppKey,
  toHex,
  type VerusLib,
} from '../src/sovdata/index';

const varint = require('verus-typescript-primitives/dist/utils/varint').default;
const { BN } = require('bn.js');

const FILE = path.join(__dirname, 'fixtures', 'sovdata-wallet-answer.json');
const { answers } = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const good = answers.filter((a: any) => !a.expect.refused);
const spending = answers.find((a: any) => a.expect.refused);

const bytes = (...b: number[]) => Uint8Array.from(b);
const num = (n: number): Uint8Array => new Uint8Array(varint.encode(new BN(String(n))).buffer);
const field = (b: Uint8Array) => concat(compactSize(b.length), b);
const sealed = (a: any) => ({ epk: fromHex(a.epk), objectdata: fromHex(a.objectdata) });
const plainOf = (lib: VerusLib, a: any) => lib.decryptData(fromHex(a.oneTime.ivk), fromHex(a.epk), fromHex(a.objectdata));

/** Throws a SealError with this code, whose message holds nothing that could be a piece of a key. */
const refuses = (fn: () => unknown, code: string, what: string) =>
  assert.throws(
    fn,
    (e) => e instanceof SealError && e.code === code && !/[0-9a-f]{8}|\d,\d/i.test(e.message),
    `${what}: expected ${code}`,
  );

const untouched: VerusLib = {
  zGetEncryptionAddress: () => assert.fail('the library was called'),
  encryptData: () => assert.fail('the library was called'),
  decryptData: () => assert.fail('the library was called'),
};

// An answer put together by hand. The three keys are fillers: reading doesn't check that they belong together.
const IVK = new Uint8Array(32).fill(0xa1);
const EXTFVK = new Uint8Array(169).fill(0xb2);
const ADDRESS = new Uint8Array(43).fill(0xc3);
const KEYS = concat(IVK, EXTFVK, ADDRESS);
const ID = Uint8Array.from({ length: 20 }, (_, i) => i + 1);
const BARE = concat(bytes(0), KEYS);
const DD_KEY = fromHex('08a2ebb2c55f83a8e2a426a53320ed4d42124f4d');
const wrap = (dd: Uint8Array, version = 1) => concat(DD_KEY, bytes(version), field(dd));
const descriptor = (flags: number, ...fields: Uint8Array[]) => concat(bytes(1), num(flags), ...fields);

test('reads each recorded answer: address, key, request id, which form', async () => {
  const lib = await sharedVerusLib();
  assert.equal(good.length, 4);
  for (const a of good) {
    const got = openWalletAnswer(lib, fromHex(a.oneTime.ivk), sealed(a));
    assert.ok(equalBytes(got.address, fromHex(a.expect.address)), `${a.name}: address`);
    assert.ok(equalBytes(got.ivk, fromHex(a.expect.ivk)), `${a.name}: key`);
    assert.equal(got.requestId && toHex(got.requestId), a.expect.requestId, a.name);
    assert.equal(got.wrapped, a.expect.wrapped, a.name);
    // A worker hands these buffers over, so they must hold nothing else.
    assert.deepEqual([got.address.buffer.byteLength, got.ivk.buffer.byteLength], [43, 32], a.name);
  }
  assert.deepEqual(good.map((a: any) => [a.expect.wrapped, a.expect.requestId !== null]), [[false, false], [false, true], [true, false], [true, true]]);
});

test('refuses an answer with a spending key', async () => {
  const lib = await sharedVerusLib();
  refuses(() => openWalletAnswer(lib, fromHex(spending.oneTime.ivk), sealed(spending)), 'SEAL_SPENDING_KEY', 'recorded');
  const withKey = concat(bytes(2), KEYS, new Uint8Array(169).fill(0xd4));
  refuses(() => readAppKey(withKey), 'SEAL_SPENDING_KEY', 'bare');
  refuses(() => readAppKey(wrap(descriptor(0, field(withKey)))), 'SEAL_SPENDING_KEY', 'wrapped');
});

test('refuses every cut-off length of a good answer, and a byte after its end', async () => {
  const lib = await sharedVerusLib();
  for (const a of good) {
    const plain = plainOf(lib, a);
    readAppKey(plain);
    for (let n = 0; n < plain.length; n++) refuses(() => readAppKey(plain.slice(0, n)), 'SEAL_WIRE', `${a.name}, cut to ${n} bytes`);
    refuses(() => readAppKey(concat(plain, bytes(0))), 'SEAL_WIRE', `${a.name}, a byte after the end`);
  }
});

test('refuses a key that does not fit its address', async () => {
  const lib = await sharedVerusLib();
  for (const [i, a] of good.entries()) {
    const plain = plainOf(lib, a);
    plain.set(fromHex(good[(i + 1) % good.length].expect.address), plain.length - 43);
    const again = lib.encryptData(fromHex(a.oneTime.address), plain);
    refuses(() => openWalletAnswer(lib, fromHex(a.oneTime.ivk), again), 'SEAL_KEY', a.name);
  }
});

test('refuses an answer it cannot open, before or in the library', async () => {
  const lib = await sharedVerusLib();
  const [a, b] = good;
  const ivk = fromHex(a.oneTime.ivk);
  const { epk, objectdata } = sealed(a);
  refuses(() => openWalletAnswer(lib, fromHex(b.oneTime.ivk), { epk, objectdata }), 'SEAL_OPEN_FAILED', "another request's key");
  const changed = objectdata.slice();
  changed[40] ^= 1;
  refuses(() => openWalletAnswer(lib, ivk, { epk, objectdata: changed }), 'SEAL_OPEN_FAILED', 'one changed byte');

  // None of these reaches the library, which would walk an object with a length for minutes.
  const endless = { length: 2 ** 31 } as never;
  const early = (key: unknown, answer: unknown, code: string, what: string) =>
    refuses(() => openWalletAnswer(untouched, key as never, answer as never), code, what);
  for (const key of [endless, undefined, new Uint8Array(31), new Uint8Array(33)]) early(key, { epk, objectdata }, 'SEAL_KEY', 'a bad one-time key');
  // Anyone can seal to every key at once with the first; the others are no header at all.
  for (const bad of [new Uint8Array(32), epk.slice(1), endless, undefined]) early(ivk, { epk: bad, objectdata }, 'SEAL_EPK', 'a bad header');
  for (const bad of [endless, 'ab', undefined, [1, 2]]) early(ivk, { epk, objectdata: bad }, 'SEAL_WIRE', 'no bytes');
  early(ivk, { epk, objectdata: new Uint8Array(4097) }, 'SEAL_TOO_LARGE', '4097 bytes');
  refuses(() => openWalletAnswer(lib, ivk, { epk, objectdata: new Uint8Array(4096) }), 'SEAL_OPEN_FAILED', '4096 bytes');
  for (const none of [null, undefined, 'ab', {}]) early(ivk, none, 'SEAL_WIRE', 'no answer');
});

test('a library that gives back something else than bytes is an answer that did not open', () => {
  for (const back of [undefined, null, 'text', new ArrayBuffer(8)]) {
    const lib = { ...untouched, decryptData: () => back } as unknown as VerusLib;
    refuses(() => openWalletAnswer(lib, fromHex(good[0].oneTime.ivk), sealed(good[0])), 'SEAL_OPEN_FAILED', String(back));
  }
});

test('reads exactly the layout, and refuses any flag, version or type it does not know', () => {
  const same = (plain: Uint8Array, what: string, requestId: Uint8Array | null = null) => {
    const got = readAppKey(plain);
    assert.ok(equalBytes(got.ivk, IVK) && equalBytes(got.address, ADDRESS), what);
    assert.deepEqual(got.requestId, requestId, what);
  };
  const wire = (plain: unknown, what: string) => refuses(() => readAppKey(plain as never), 'SEAL_WIRE', what);

  same(BARE, 'bare');
  same(concat(bytes(1, 1, 2), ID, KEYS), 'a request id', ID);
  for (const flags of [4, 5, 8, 128, 2 ** 32, 2 ** 32 + 1]) wire(concat(num(flags), KEYS), `flags ${flags}`);
  wire(concat(bytes(1, 1, 2), ID, KEYS.slice(1)), 'a key one byte short');
  wire(concat(bytes(1, 0, 2), ID, KEYS), 'request id, version 0');
  wire(concat(bytes(1, 2, 2), ID, KEYS), 'request id, version 2');
  // Type 1 is a name, 3 an x-address. This name has the length of an id, so that only its type gives it away.
  wire(concat(bytes(1, 1, 1), field(ID), KEYS), 'a name as request id');
  wire(concat(bytes(1, 1, 3), ID, KEYS), 'an x-address as request id');
  for (const x of [undefined, null, 'ab', [0], { length: 2 ** 31 }, new ArrayBuffer(245)]) wire(x, 'not bytes');

  const data = field(BARE);
  const extra = field(bytes(9, 9, 9));
  same(wrap(descriptor(0, data)), 'wrapped');
  // What a descriptor may say about its data doesn't change the key inside it.
  same(wrap(descriptor(2, data, extra)), 'a salt');
  same(wrap(descriptor(32, data, extra)), 'a label');
  same(wrap(descriptor(64, data, extra)), 'a MIME type');
  same(wrap(descriptor(128, ID, data)), 'a data type');
  same(wrap(descriptor(226, ID, data, extra, extra, extra)), 'all four');
  wire(wrap(descriptor(0, data), 2), 'outer version 2');
  wire(wrap(concat(bytes(2, 0), data)), 'inner version 2');
  // Encrypted once more, or carrying a key or a header of its own: not the plain answer.
  for (const flags of [1, 4, 8, 16, 256, 2 ** 32]) {
    wire(wrap(descriptor(flags, data, extra)), `descriptor flags ${flags}`);
    wire(wrap(descriptor(flags, data)), `descriptor flags ${flags}, no field for it`);
  }
  wire(wrap(descriptor(0, data, bytes(0))), 'a byte after the descriptor');
  wire(concat(wrap(descriptor(0, data)), bytes(0)), 'a byte after the whole');
  wire(wrap(descriptor(0, field(concat(BARE, bytes(0))))), 'a byte after the answer');
  wire(wrap(descriptor(0, field(wrap(descriptor(0, data))))), 'wrapped twice');
});

test('whatever the bytes, only a SealError comes out', async () => {
  const lib = await sharedVerusLib();
  const onlySealErrors = (plain: Uint8Array) => {
    try {
      readAppKey(plain);
    } catch (e) {
      assert.ok(e instanceof SealError && !/[0-9a-f]{8}|\d,\d/i.test(e.message), 'not a SealError');
    }
  };
  for (const a of good) {
    const plain = plainOf(lib, a);
    for (let i = 0; i < plain.length; i++) {
      for (const bit of [1, 0x80, 0xff]) {
        const changed = plain.slice();
        changed[i] ^= bit;
        onlySealErrors(changed);
      }
    }
  }
  for (let i = 0; i < 2000; i++) onlySealErrors(concat(i % 2 ? DD_KEY : bytes(i % 8), bytes(1), new Uint8Array(randomBytes(i % 400))));
  // The raw library throws plain strings; a library that does anything of the kind is a failed opening.
  const [a] = good;
  for (const thrown of ['a string', new TypeError('x'), null]) {
    const broken: VerusLib = { ...untouched, decryptData: () => { throw thrown; } };
    refuses(() => openWalletAnswer(broken, fromHex(a.oneTime.ivk), sealed(a)), 'SEAL_OPEN_FAILED', String(thrown));
  }
});

test('no copy of the keys stays behind, only what is returned', async (t) => {
  const lib = await sharedVerusLib();
  const opened: Uint8Array[] = [];
  const watched: VerusLib = {
    ...lib,
    decryptData: (...args) => {
      const out = lib.decryptData(...args);
      opened.push(out);
      return out;
    },
  };
  const slice = Uint8Array.prototype.slice;
  for (const a of answers) {
    const plain = plainOf(lib, a);
    const copies: Uint8Array[] = [];
    t.mock.method(Uint8Array.prototype, 'slice', function (this: Uint8Array, ...args: number[]) {
      const out = slice.apply(this, args);
      copies.push(out);
      return out;
    });
    let got: ReturnType<typeof readAppKey> | undefined;
    try {
      got = readAppKey(plain);
    } catch { /* the spending key */ }
    t.mock.restoreAll();
    assert.ok(copies.length > 0);
    const held = copies.filter((c) => c !== got?.ivk && c !== got?.address && c.length >= 32 && c.some((x) => x !== 0));
    assert.equal(held.length, 0, `${a.name}: ${held.length} copies hold more than the result`);
    assert.ok(equalBytes(plain, plainOf(lib, a)), "the caller's bytes are left alone");

    opened.length = 0;
    try {
      openWalletAnswer(watched, fromHex(a.oneTime.ivk), sealed(a));
    } catch { /* the spending key */ }
    assert.ok(opened[0].length > 200 && opened[0].every((x) => x === 0), `${a.name}: the opened answer is wiped`);
  }
});
