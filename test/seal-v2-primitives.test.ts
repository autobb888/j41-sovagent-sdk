import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lp,
  hkdf32,
  aeadSeal,
  aeadOpen,
  pad,
  unpad,
  BUCKETS,
  MAX_PADDED_CONTENT,
} from '../src/crypto/seal-v2/primitives';
import { SealError, OPEN_FAILED_MESSAGE } from '../src/crypto/seal-v2/errors';

const u8 = (...xs: number[]) => Uint8Array.from(xs);
const code = (e: unknown) => (e instanceof SealError ? e.code : undefined);

test('lp is injective: lp(a‖b, c) differs from lp(a, b‖c)', () => {
  const a = u8(1, 2);
  const b = u8(3);
  const c = u8(4, 5);
  const ab = u8(1, 2, 3);
  const bc = u8(3, 4, 5);
  assert.notDeepEqual(lp(ab, c), lp(a, bc));
  assert.deepEqual(lp(u8(7)), u8(0, 0, 0, 1, 7));
  assert.deepEqual(lp(), new Uint8Array(0));
  assert.deepEqual(lp(new Uint8Array(0)), u8(0, 0, 0, 0));
});

test('hkdf32 is deterministic, 32 bytes, and separated by salt and info', () => {
  const ikm = new Uint8Array(32).fill(1);
  const a = hkdf32('j41/v2/test', ikm, u8(1));
  assert.equal(a.length, 32);
  assert.deepEqual(a, hkdf32('j41/v2/test', ikm, u8(1)));
  assert.notDeepEqual(a, hkdf32('j41/v2/other', ikm, u8(1)));
  assert.notDeepEqual(a, hkdf32('j41/v2/test', ikm, u8(2)));
});

test('two aeadSeal calls on the same input give different nonces', () => {
  const key = new Uint8Array(32).fill(5);
  const pt = u8(1, 2, 3);
  const x = aeadSeal(key, pt, u8(9));
  const y = aeadSeal(key, pt, u8(9));
  assert.equal(x.nonce.length, 24);
  assert.notDeepEqual(x.nonce, y.nonce);
  assert.deepEqual(aeadOpen(key, x.nonce, x.ct, u8(9)), pt);
});

test('aeadOpen with a flipped aad bit throws SEAL_OPEN_FAILED', () => {
  const key = new Uint8Array(32).fill(5);
  const s = aeadSeal(key, u8(1, 2, 3), u8(0x10));
  assert.throws(() => aeadOpen(key, s.nonce, s.ct, u8(0x11)), (e) => code(e) === 'SEAL_OPEN_FAILED' && (e as Error).message === OPEN_FAILED_MESSAGE);
  const ct = new Uint8Array(s.ct);
  ct[0] ^= 1;
  assert.throws(() => aeadOpen(key, s.nonce, ct, u8(0x10)), (e) => code(e) === 'SEAL_OPEN_FAILED');
  assert.throws(() => aeadOpen(key, s.nonce.subarray(0, 23), s.ct, u8(0x10)), (e) => code(e) === 'SEAL_OPEN_FAILED');
  assert.throws(() => aeadOpen(new Uint8Array(31), s.nonce, s.ct, u8(0x10)), (e) => code(e) === 'SEAL_KEY');
});

test('bucket edges: 0, 253, 254, 255, 256 and 16,382 B round trip; 16,383, 16,384 and 16,385 B throw SEAL_TOO_LARGE', () => {
  assert.equal(MAX_PADDED_CONTENT, 16382);
  for (const n of [0, 253, 254, 255, 256, 1022, 1023, 16382]) {
    const p = new Uint8Array(n).map((_, i) => (i * 7 + 1) & 0xff);
    assert.deepEqual(unpad(pad(p)), p, `length ${n}`);
  }
  for (const n of [16383, 16384, 16385]) {
    assert.throws(() => pad(new Uint8Array(n)), (e) => code(e) === 'SEAL_TOO_LARGE', `length ${n}`);
  }
});

test('padded lengths are exactly the bucket sizes', () => {
  assert.deepEqual([...BUCKETS], [256, 1024, 4096, 16384]);
  const cases: Array<[number, number]> = [[0, 256], [254, 256], [255, 1024], [1022, 1024], [1023, 4096], [4094, 4096], [4095, 16384], [16382, 16384]];
  for (const [n, bucket] of cases) assert.equal(pad(new Uint8Array(n)).length, bucket, `length ${n}`);
});

test('unpad refuses a length past the content, a non-bucket size and non-zero filler', () => {
  const good = pad(u8(1, 2, 3));
  const long = new Uint8Array(good);
  long[0] = 0xff;
  assert.throws(() => unpad(long), (e) => code(e) === 'SEAL_OPEN_FAILED');
  assert.throws(() => unpad(good.subarray(0, 255)), (e) => code(e) === 'SEAL_OPEN_FAILED');
  const dirty = new Uint8Array(good);
  dirty[200] = 1;
  assert.throws(() => unpad(dirty), (e) => code(e) === 'SEAL_OPEN_FAILED');
});
