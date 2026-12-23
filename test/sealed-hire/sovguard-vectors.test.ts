/** The forms of question, answer and bindings are fixed: made once and kept (scripts/make-sovguard-vectors.ts). Both halves. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { verifySigndataOffline } from '../../src/identity/witness-verify';
import { openAnswer } from '../../src/sealed-hire/sovguard/answer';
import { pickKeys } from '../../src/sealed-hire/sovguard/bindings';
import { sealPiece } from '../../src/sealed-hire/sovguard/content';
import { sealQuestion } from '../../src/sealed-hire/sovguard/question';
import * as half from '../../src/sealed-hire/sovguard/server';
import { checkVectors } from './sovguard-check';
import { hex } from './helper';

const V = JSON.parse(readFileSync(join(__dirname, 'sovguard-vectors.json'), 'utf8'));
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const raw = (s: string) => Uint8Array.from(Buffer.from(s, 'base64url'));
const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
const lp = (...parts: Array<string | Uint8Array>) => Buffer.concat(parts.flatMap((p) => {
  const b = Buffer.from(p as any);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return [n, b];
}));
const hmac = (key: string | Uint8Array, ...parts: Uint8Array[]) => createHmac('sha256', key).update(Buffer.concat(parts)).digest();
/** RFC 5869 for 32 bytes, by hand: Node takes no `info` as long as a wrap. */
const hkdf = (salt: string, ikm: Uint8Array, info: Uint8Array) => new Uint8Array(hmac(hmac(salt, ikm), info, Uint8Array.of(1)));
/** Without the filling, by hand. */
const unfilled = (b: Uint8Array) => Buffer.from(b.subarray(2, 2 + (b[0] << 8) + b[1])).toString('utf8');
const signedBy = (key: string, text: string, sig: string) =>
  verify(null, Buffer.from(text), createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw(key)]), format: 'der', type: 'spki' }), raw(sig));

test('SovGuard\'s half', () => checkVectors(half, V));

test('the asking half takes these keys and these answers', () => {
  const picked = pickKeys(V.list, {
    identity: V.owner.identity, pinned: [V.list.signing[0].key], now: V.now, seen: { signing: 0, sealing: 0 },
    signedByIdentity: (text, sig) => verifySigndataOffline({ datahashHex: sha(text), signature: sig, signerIAddress: V.owner.identity, ...V.owner }).verified,
  });
  assert.equal(hex(picked.sealing.keyId), V.sealingKeyId);
  for (const { body, content, keys, answer } of V.questions) {
    const k = { hash: keys.hash, content: h(keys.content), answer: h(keys.answer) };
    assert.deepEqual(openAnswer(answer.wire, k, picked.signer), { result: answer.result, code: answer.code, rules: answer.rules, ts: answer.now });
    assert.equal(Buffer.from(sealPiece(k, 0, Buffer.concat([h(content), Buffer.alloc(256 - content.length / 2)]))).toString('base64url'), body.sealed);
  }
});

test('the same question again is the same but for the wrap and what comes from it', async () => {
  const { asked, random, body } = V.questions[0];
  const left = [...random];
  const again = await sealQuestion(asked, (await half.loadSovguardKeys({ signing: V.kept.signing.map((k: any) => ({ ...k, secret: h(k.secret) })), sealing: V.kept.sealing.map((k: any) => ({ ...k, secret: h(k.secret) })) }, V.owner, V.now)).newest, (n) => {
    const next = h(left.shift());
    assert.equal(next.length, n);
    return next;
  });
  assert.deepEqual(left, []);
  const [a, b] = [JSON.parse(again.question), JSON.parse(body.question)];
  assert.deepEqual([a.h, a.n], [b.h, b.n]);
  assert.notEqual(a.w, b.w);
});

test('question, answer and bindings, calculated without this package', () => {
  const [signing] = V.list.signing;
  const [sealing] = V.list.sealing;
  assert.ok(signing.binding.includes(`|${sha(raw(signing.key))}|`));
  const seal = raw(sealing.key);
  assert.ok(sealing.binding.includes(`|${sha(raw(signing.key))}|`));
  assert.ok(sealing.binding.includes(`|${hex(seal.subarray(0, 43))}|${sha(seal.subarray(43))}|sealed-check|`));
  assert.ok(signedBy(signing.key, sealing.binding, sealing.sig));
  for (const { asked, random, keys, body, content: about, answer } of V.questions) {
    assert.equal(sha(body.question), keys.hash);
    const o = JSON.parse(body.question);
    // The first random number is the one of the content, then the fresh key, then the nonce.
    const [nonce, secret, n] = random.map(h);
    const info = lp(raw(o.w));
    assert.equal(hex(hkdf('j41/v2/sovguard-answer', secret, info)), keys.answer);
    assert.equal(hex(hkdf('j41/v2/sovguard-content', secret, info)), keys.content);
    assert.deepEqual(raw(o.n), n);
    const own = hkdf('j41/v2/sovguard-question', secret, info);
    const content = unfilled(xchacha20poly1305(own, n, lp('j41/v2/sovguard-question', JSON.stringify(o.h))).decrypt(raw(o.c)));
    const { what, hash, size, file, mode, canaries, exceptions, pass } = asked;
    assert.equal(content, JSON.stringify({ v: 1, what, hash, size, file, mode, canaries, exceptions, pass, nonce: hex(nonce) }));
    // What it is about: filled up to 256 bytes, and the nonce of the first piece is all zeros.
    const opened = Buffer.from(xchacha20poly1305(h(keys.content), new Uint8Array(24)).decrypt(raw(body.sealed)));
    assert.equal(opened.toString('hex'), about.padEnd(512, '0'));
    assert.deepEqual([sha(h(about)), about.length / 2], [hash, size]);

    const { wire, result, code, rules, now } = answer;
    const { text, sig } = JSON.parse(unfilled(xchacha20poly1305(h(keys.answer), raw(wire.n), lp('j41/v2/sovguard-answer', keys.hash)).decrypt(raw(wire.c))));
    assert.equal(text, `J41-SG-ANSWER|v:1|Question:${keys.hash}|Result:${result}|Code:${code}|Rules:${rules}|Ts:${now}`);
    assert.ok(signedBy(signing.key, text, sig));
    assert.equal(raw(wire.c).length, 1024 + 16);
  }
});
