import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { aeadOpen, hkdf32, lp, pad, unpad, sha256 } from '../src/crypto/seal-v2/primitives';
import { generateSealKeys } from '../src/crypto/seal-v2/keys';
import { unwrapSecret } from '../src/crypto/seal-v2/wrap';
import { deriveDirectionKeys, openFrame, ReplayWindow, signingDigest } from '../src/crypto/seal-v2/frame';
import { decodeFrame } from '../src/crypto/seal-v2/wire';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';

const V = JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors', 'seal-v2.json'), 'utf8'));
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

test('lp vectors', () => {
  for (const c of V.lp) assert.equal(hex(lp(...c.parts.map(h))), c.out);
});

test('hkdf32 vectors', () => {
  for (const c of V.hkdf32) assert.equal(hex(hkdf32(c.salt, h(c.ikm), h(c.info))), c.out);
});

test('AEAD vectors (fixed nonce): XChaCha20-Poly1305 output and aeadOpen', () => {
  for (const c of V.aead) {
    assert.equal(hex(xchacha20poly1305(h(c.key), h(c.nonce), h(c.aad)).encrypt(h(c.pt))), c.ct);
    assert.equal(hex(aeadOpen(h(c.key), h(c.nonce), h(c.ct), h(c.aad))), c.pt);
  }
});

test('padding vectors', () => {
  for (const c of V.pad) {
    assert.equal(hex(pad(h(c.content))), c.padded);
    assert.equal(hex(unpad(h(c.padded))), c.content);
  }
});

test('direction key vectors', () => {
  const k = deriveDirectionKeys(h(V.directionKeys.contractKey));
  assert.equal(hex(k.b2s), V.directionKeys.b2s);
  assert.equal(hex(k.s2b), V.directionKeys.s2b);
});

test('key generation vector (both halves, keyId)', async () => {
  const k = await generateSealKeys(h(V.keys.secret), V.keys.scope);
  assert.equal(hex(k.pub.verusAddress), V.keys.verusAddress);
  assert.equal(hex(k.ivk), V.keys.ivk);
  assert.equal(hex(sha256(k.pub.ek)), V.keys.ekSha256);
  assert.equal(hex(sha256(k.dk)), V.keys.dkSha256);
  assert.equal(hex(k.pub.keyId), V.keys.keyId);
});

test('wrap vector (decrypt side): the Verus half opens to r and the wrap to S', async () => {
  const k = await generateSealKeys(h(V.keys.secret), V.keys.scope);
  const w = V.wrap.wrap;
  const wrap = { epk: h(w.epk), cV: h(w.cV), ctM: h(w.ctM), nonce: h(w.nonce), sealed: h(w.sealed) };
  const lib = await sharedVerusLib();
  assert.equal(hex(lib.decryptData(k.ivk, wrap.epk, wrap.cV)), V.wrap.expectedR);
  const ctx = { ...V.wrap.ctx, recipientKeyId: h(V.wrap.ctx.recipientKeyId) };
  assert.equal(hex(await unwrapSecret(wrap, k, ctx)), V.wrap.expectedS);
});

test('frame vector (decrypt side) and its signing digest', () => {
  const f = decodeFrame(V.frames.wire);
  assert.equal(hex(signingDigest(f.header, f.nonce, f.ct)), V.frames.signingDigest);
  const keys = deriveDirectionKeys(h(V.frames.contractKey));
  const out = openFrame(f, { key: keys.b2s, senderPub: h(V.frames.senderPub), window: new ReplayWindow(64), expect: { channel: 'contract-vector', dir: 'b2s' } });
  assert.equal(Buffer.from(out.plaintext).toString('utf8'), V.frames.expectedPlaintext);
  assert.equal(out.header.seq, 7);
});
