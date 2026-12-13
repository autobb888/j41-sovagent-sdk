/**
 * Stage 1B Task 2: the wire forms of a wrap and a seal public key (map §3.1). The vectors come from an independent
 * Python implementation (test/fixtures/contract-text-goldens.json, shared with the backend).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeWrap, decodeWrap, wrapHash, encodeSealPublicKey, decodeSealPublicKey } from '../src/contracts/wire.js';
import { computeKeyId } from '../src/crypto/seal-v2/keys.js';

const W = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'contract-text-goldens.json'), 'utf8')).wire as Record<string, string>;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const wrapBytes = hex(W.wrapHex);
const parts = {
  epk: wrapBytes.slice(0, 32), cV: wrapBytes.slice(32, 80), ctM: wrapBytes.slice(80, 1168),
  nonce: wrapBytes.slice(1168, 1192), sealed: wrapBytes.slice(1192, 1240),
};

test('a wrap encodes to the golden string and decodes back', () => {
  assert.equal(encodeWrap(parts), W.wrap);
  const d = decodeWrap(W.wrap);
  for (const k of Object.keys(parts) as (keyof typeof parts)[]) assert.equal(toHex(d[k]), toHex(parts[k]));
  assert.equal(wrapHash(W.wrap), W.wrapHash);
});

test('a wrap of any other length is refused', () => {
  const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
  assert.throws(() => decodeWrap(b64(wrapBytes.slice(0, 1239))));
  assert.throws(() => decodeWrap(b64(new Uint8Array(1241))));
  assert.throws(() => encodeWrap({ ...parts, epk: new Uint8Array(31) }));
  assert.throws(() => wrapHash(b64(wrapBytes.slice(0, 1239))));
});

test('only unpadded base64url is accepted', () => {
  assert.throws(() => decodeWrap(W.wrap + '='));
  assert.throws(() => decodeWrap(W.wrap.replace(/-/g, '+').replace(/_/g, '/')));
  assert.throws(() => decodeWrap(W.wrap.slice(0, -1) + '!'));
});

test('a base64url string with non-zero padding bits is refused (one encoding per wrap)', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = W.wrap[W.wrap.length - 1];
  const alias = W.wrap.slice(0, -1) + alphabet[alphabet.indexOf(last) + 1];
  assert.deepEqual(Buffer.from(alias, 'base64url'), Buffer.from(W.wrap, 'base64url'));
  assert.throws(() => decodeWrap(alias));
});

test('a seal public key encodes to the golden string, and decoding recomputes keyId', () => {
  const verusAddress = hex(W.verusAddressHex);
  const ek = hex(W.ekHex);
  assert.equal(encodeSealPublicKey({ verusAddress, ek }), W.sealPublicKey);
  const pk = decodeSealPublicKey(W.sealPublicKey);
  assert.equal(toHex(pk.verusAddress), W.verusAddressHex);
  assert.equal(toHex(pk.ek), W.ekHex);
  assert.equal(toHex(pk.keyId), W.keyIdHex);
  assert.equal(toHex(pk.keyId), toHex(computeKeyId(verusAddress, ek)));
  assert.equal(pk.suite, 'j41-seal-v2');
});

test('a seal public key of the wrong length is refused', () => {
  const b = Buffer.from(W.sealPublicKey, 'base64url');
  assert.throws(() => decodeSealPublicKey(b.subarray(0, b.length - 1).toString('base64url')));
  assert.throws(() => decodeSealPublicKey(Buffer.concat([b, Buffer.alloc(1)]).toString('base64url')));
});
