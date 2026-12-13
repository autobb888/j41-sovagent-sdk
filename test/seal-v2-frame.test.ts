import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';
import {
  deriveDirectionKeys,
  sealFrame,
  openFrame,
  ReplayWindow,
  headerBytes,
  signingDigest,
  MAX_FRAME_PLAINTEXT,
  type Frame,
  type FrameHeader,
} from '../src/crypto/seal-v2/frame';
import { encodeFrame, decodeFrame, b64u } from '../src/crypto/seal-v2/wire';
import { aeadSeal, lp, pad, utf8Bytes } from '../src/crypto/seal-v2/primitives';
import { SealError } from '../src/crypto/seal-v2/errors';

const code = (e: unknown) => (e instanceof SealError ? e.code : undefined);
const contractKey = new Uint8Array(32).fill(3);
const keys = deriveDirectionKeys(contractKey);
const buyerSign = new Uint8Array(32).fill(11);
const sellerSign = new Uint8Array(32).fill(12);
const buyerPub = ed25519.getPublicKey(buyerSign);
const sellerPub = ed25519.getPublicKey(sellerSign);
const EXP = { channel: 'contract-1', dir: 'b2s' as const };
const EXP_S2B = { channel: 'contract-1', dir: 's2b' as const };

function hdr(seq: number, dir: 'b2s' | 's2b' = 'b2s') {
  return { channel: 'contract-1', dir, seq, requestId: `req-${seq}` };
}

function seal(seq: number, text = `hello ${seq}`, dir: 'b2s' | 's2b' = 'b2s'): Frame {
  return sealFrame({
    key: dir === 'b2s' ? keys.b2s : keys.s2b,
    signSecret: dir === 'b2s' ? buyerSign : sellerSign,
    header: hdr(seq, dir),
    plaintext: utf8Bytes(text),
  });
}

test('round trip both directions, through the wire', () => {
  const w1 = new ReplayWindow(64);
  const w2 = new ReplayWindow(64);
  const f1 = decodeFrame(encodeFrame(seal(0, 'question')));
  const o1 = openFrame(f1, { key: keys.b2s, senderPub: buyerPub, window: w1, expect: EXP });
  assert.equal(Buffer.from(o1.plaintext).toString(), 'question');
  assert.equal(o1.header.v, 2);
  assert.equal(o1.header.suite, 'j41-seal-v2');
  const f2 = decodeFrame(encodeFrame(seal(0, 'answer', 's2b')));
  const o2 = openFrame(f2, { key: keys.s2b, senderPub: sellerPub, window: w2, expect: EXP_S2B });
  assert.equal(Buffer.from(o2.plaintext).toString(), 'answer');
  assert.notDeepEqual(keys.b2s, keys.s2b);
});

test('a b2s frame does not open with the s2b key', () => {
  assert.throws(() => openFrame(seal(0), { key: keys.s2b, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP }), (e) => code(e) === 'SEAL_OPEN_FAILED');
});

test('the largest plaintext fits one frame and one byte more is refused', () => {
  const f = sealFrame({ key: keys.b2s, signSecret: buyerSign, header: hdr(0), plaintext: new Uint8Array(MAX_FRAME_PLAINTEXT) });
  assert.equal(f.ct.length, 16384 + 16);
  assert.equal(openFrame(decodeFrame(encodeFrame(f)), { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP }).plaintext.length, MAX_FRAME_PLAINTEXT);
  assert.throws(() => sealFrame({ key: keys.b2s, signSecret: buyerSign, header: hdr(1), plaintext: new Uint8Array(MAX_FRAME_PLAINTEXT + 1) }), (e) => code(e) === 'SEAL_TOO_LARGE');
  assert.equal(sealFrame({ key: keys.b2s, signSecret: buyerSign, header: hdr(2), plaintext: new Uint8Array(0) }).ct.length, 256 + 16);
});

test('the replay window: duplicate refused; out of order inside 64 accepted once; below the window refused; survives toJSON/from', () => {
  const frames = Array.from({ length: 70 }, (_, i) => seal(i));
  const w = new ReplayWindow(64);
  const open = (f: Frame, win = w) => openFrame(f, { key: keys.b2s, senderPub: buyerPub, window: win, expect: EXP });
  // Out of order inside the window: 10, then 3, 7, 0 — each accepted once.
  for (const i of [10, 3, 7, 0]) open(frames[i]);
  for (const i of [10, 3, 7, 0]) assert.throws(() => open(frames[i]), (e) => code(e) === 'SEAL_REPLAY', `dup ${i}`);
  open(frames[69]);
  // 69 - 64 = 5 is the first seq below the window.
  assert.throws(() => open(frames[5]), (e) => code(e) === 'SEAL_REPLAY');
  open(frames[6]);
  const restored = ReplayWindow.from(JSON.parse(JSON.stringify(w)));
  assert.throws(() => open(frames[69], restored), (e) => code(e) === 'SEAL_REPLAY');
  assert.throws(() => open(frames[6], restored), (e) => code(e) === 'SEAL_REPLAY');
  open(frames[8], restored);
  assert.throws(() => new ReplayWindow(63), (e) => code(e) === 'SEAL_REPLAY');
  assert.throws(() => ReplayWindow.from({ size: 64, top: 3, bits: 'zz' }), (e) => code(e) === 'SEAL_REPLAY');
});

test('a frame that fails does not consume its seq', () => {
  const w = new ReplayWindow(64);
  const good = seal(5);
  const bad: Frame = { ...good, ct: new Uint8Array(good.ct) };
  bad.ct[0] ^= 1;
  const resigned: Frame = { ...bad, sig: ed25519.sign(signingDigest(bad.header, bad.nonce, bad.ct), buyerSign) };
  assert.throws(() => openFrame(resigned, { key: keys.b2s, senderPub: buyerPub, window: w, expect: EXP }), (e) => code(e) === 'SEAL_OPEN_FAILED');
  openFrame(good, { key: keys.b2s, senderPub: buyerPub, window: w, expect: EXP });
});

test('a commit mismatch is refused: the sender signs a frame whose commit does not match the sealed plaintext', () => {
  const kf = new Uint8Array(randomBytes(32));
  const plaintext = utf8Bytes('what was really sent');
  const claimed = utf8Bytes('what the header claims');
  const commit = b64u(hmac(sha256, kf, lp(utf8Bytes('j41/v2/frank'), claimed)));
  const header: FrameHeader = { v: 2, suite: 'j41-seal-v2', ...hdr(0), commit };
  const body = new Uint8Array([...kf, ...plaintext]);
  const { nonce, ct } = aeadSeal(keys.b2s, pad(body), headerBytes(header));
  const sig = ed25519.sign(signingDigest(header, nonce, ct), buyerSign);
  assert.throws(() => openFrame({ header, nonce, ct, sig }, { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP }), (e) => code(e) === 'SEAL_COMMIT');
});

test('a wrong senderPub is refused', () => {
  assert.throws(() => openFrame(seal(0), { key: keys.b2s, senderPub: sellerPub, window: new ReplayWindow(64), expect: EXP }), (e) => code(e) === 'SEAL_SIGNATURE');
  const f = seal(1);
  const changed = { ...f, header: { ...f.header, requestId: 'req-other' } };
  assert.throws(() => openFrame(changed, { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP }), (e) => code(e) === 'SEAL_SIGNATURE');
});

test('unknown v or suite is refused', () => {
  const f = seal(0);
  for (const header of [{ ...f.header, v: 3 }, { ...f.header, suite: 'j41-seal-v3' }]) {
    assert.throws(() => openFrame({ ...f, header: header as any }, { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP }), (e) => code(e) === 'SEAL_VERSION');
    const wire = JSON.parse(encodeFrame(f));
    wire.h = header;
    assert.throws(() => decodeFrame(JSON.stringify(wire)), (e) => code(e) === 'SEAL_VERSION');
  }
});

test('non-canonical wire input is refused before any crypto: padded base64, an extra field, a 23-byte nonce', () => {
  const wire = encodeFrame(seal(0));
  assert.doesNotThrow(() => decodeFrame(wire));
  const obj = JSON.parse(wire);
  const variants: Array<[string, string]> = [
    ['padded base64', JSON.stringify({ ...obj, s: obj.s + '==' })],
    ['standard base64 alphabet', JSON.stringify({ ...obj, n: obj.n.replace(/-/g, '+').replace(/_/g, '/') + (obj.n.includes('-') || obj.n.includes('_') ? '' : '+') })],
    ['extra top-level field', JSON.stringify({ ...obj, x: 1 })],
    ['extra header field', JSON.stringify({ ...obj, h: { ...obj.h, extra: 'y' } })],
    ['23-byte nonce', JSON.stringify({ ...obj, n: b64u(new Uint8Array(23)) })],
    ['63-byte signature', JSON.stringify({ ...obj, s: b64u(new Uint8Array(63)) })],
    ['ciphertext not a bucket', JSON.stringify({ ...obj, c: b64u(new Uint8Array(300)) })],
    ['whitespace', wire.replace('{', '{ ')],
    ['reordered keys', JSON.stringify({ s: obj.s, ...obj })],
    ['duplicate key', wire.replace('{', `{"n":"${obj.n}",`)],
    ['seq as a string', JSON.stringify({ ...obj, h: { ...obj.h, seq: '0' } })],
    ['negative seq', JSON.stringify({ ...obj, h: { ...obj.h, seq: -1 } })],
    ['bad dir', JSON.stringify({ ...obj, h: { ...obj.h, dir: 'x2y' } })],
    ['oversized', 'x'.repeat(40000)],
    ['not JSON', '{'],
  ];
  for (const [name, s] of variants) {
    assert.throws(() => decodeFrame(s), (e) => code(e) === 'SEAL_WIRE', name);
  }
});

import { verifyFrank } from '../src/crypto/seal-v2/frame';

test('a frame from another channel or direction is refused, even against a fresh window (review I2)', () => {
  const f = seal(7);
  const open = (expect: { channel: string; dir: 'b2s' | 's2b' }) =>
    openFrame(f, { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect });
  assert.throws(() => open({ channel: 'contract-2', dir: 'b2s' }), (e) => code(e) === 'SEAL_REPLAY');
  assert.throws(() => open({ channel: 'contract-1', dir: 's2b' }), (e) => code(e) === 'SEAL_REPLAY');
  assert.equal(open({ channel: 'contract-1', dir: 'b2s' }).header.seq, 7);
});

test('the recipient can prove a frame to a third party with the revealed franking key (review I3)', () => {
  const f = seal(9, 'disputed words');
  const out = openFrame(f, { key: keys.b2s, senderPub: buyerPub, window: new ReplayWindow(64), expect: EXP });
  assert.equal(out.kf.length, 32);
  const shown = decodeFrame(encodeFrame(f));
  verifyFrank(shown, buyerPub, out.kf, out.plaintext);
  assert.throws(() => verifyFrank(shown, buyerPub, out.kf, utf8Bytes('other words')), (e) => code(e) === 'SEAL_COMMIT');
  const otherKf = new Uint8Array(out.kf);
  otherKf[0] ^= 1;
  assert.throws(() => verifyFrank(shown, buyerPub, otherKf, out.plaintext), (e) => code(e) === 'SEAL_COMMIT');
  // HMAC zero-pads short keys, so kf and kf‖00 give the same commit: the length must be exact.
  const padded = new Uint8Array(33);
  padded.set(out.kf);
  assert.throws(() => verifyFrank(shown, buyerPub, padded, out.plaintext), (e) => code(e) === 'SEAL_KEY');
  assert.throws(() => verifyFrank(shown, buyerPub, out.kf.subarray(0, 31), out.plaintext), (e) => code(e) === 'SEAL_KEY');
  assert.throws(() => verifyFrank(shown, sellerPub, out.kf, out.plaintext), (e) => code(e) === 'SEAL_SIGNATURE');
});
