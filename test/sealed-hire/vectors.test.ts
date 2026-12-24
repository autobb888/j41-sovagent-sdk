/** The formats are fixed: one whole hire with all its random numbers, made once and kept (scripts/make-sealed-hire-vectors.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createPublicKey, hkdfSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateSealKeys } from '../../src/crypto/seal-v2/index';
import {
  buildDeliver, buildDispute, buildHireLine, buildKeysLost, confirmTag, hireFrameHash, HireFrames, jobKeys, jobRef, listingTermsHash, openAccept, openFile, openFrameWithKey, openHirePacket, openPacketWithKey, packetKey,
  parseAccept, parseDeliver, parseDispute, parseHireLine, parseKeysLost, sealFile, sealHirePacket, showOrder, verifyShown, verifyShownOrder, type FrameStore, type HireRole,
} from '../../src/sealed-hire/index';
import { hex } from './helper';

const V = JSON.parse(readFileSync(join(__dirname, 'vectors.json'), 'utf8'));
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const raw = (s: string) => Uint8Array.from(Buffer.from(s, 'base64url'));
/** The random numbers of the vectors, one after the other. */
function given(list: string[]) {
  const left = [...list];
  return (n: number) => {
    const next = h(left.shift() ?? '');
    assert.equal(next.length, n);
    return next;
  };
}
const lp = (...parts: Array<string | Uint8Array>) => Buffer.concat(parts.flatMap((p) => {
  const b = Buffer.from(p as any);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return [n, b];
}));
const sha = (...parts: Array<string | Uint8Array>) => { const x = createHash('sha256'); for (const p of parts) x.update(p); return x.digest('hex'); };
const hkdf = (salt: string, ikm: Uint8Array, info: Uint8Array) => hex(new Uint8Array(hkdfSync('sha256', ikm, salt, info, 32)));
const intake = () => generateSealKeys(h(V.intake.secret), V.intake.scope);

test('the line, its hash, and the hash of the listing', () => {
  assert.equal(listingTermsHash(V.listing.entry), V.listing.termsHash);
  assert.equal(buildHireLine(V.line.facts), V.line.text);
  const { dataTerms, ...facts } = V.line.facts;
  const read = parseHireLine(V.line.text) as any;
  for (const [k, v] of Object.entries(facts)) assert.deepEqual(read[k], v, k);
  assert.deepEqual(read.dataTerms, dataTerms);
  assert.equal(jobRef(V.line.text), V.line.ref);
  assert.equal(sha('j41/v2/job-ref', V.line.text), V.line.ref);
});

test('the order: sealed again to the same bytes, and opened', async () => {
  const key = await intake();
  assert.equal(hex(key.pub.keyId), V.intake.keyId);
  const o = V.order;
  const again = await sealHirePacket({ text: o.text, from: V.line.facts.from, to: V.line.facts.to, intakeKey: key.pub, random: given(o.random) });
  for (const k of ['packet', 'buyerJobKey', 'buyerSigKey'] as const) assert.equal(again.send[k], o.send[k], k);
  assert.deepEqual({ ...again.facts, wrapHash: '' }, { ...o.facts, wrapHash: '' });
  for (const k of ['kHire', 'jobSecret', 'signSecret'] as const) assert.equal(hex(again.keep[k]), o.keep[k], k);
  const got = await openHirePacket({ line: V.line.text, ...o.send }, [key]);
  assert.deepEqual([got.text, hex(got.kHire), got.ref], [o.text, o.keep.kHire, V.line.ref]);
  assert.equal(hex(packetKey(got.kHire, got.line.hireNonce)), o.packetKey);
  assert.equal(hkdf('j41/v2/packet', h(o.keep.kHire), lp(o.facts.hireNonce)), o.packetKey);
  assert.equal(openPacketWithKey(got.line, o.send.packet, h(o.packetKey)).text, o.text);
  assert.deepEqual(showOrder({ line: V.line.text, packet: o.send.packet }, got.kHire), o.shown);
  assert.deepEqual(verifyShownOrder(V.line.text, o.shown), { ref: V.line.ref, text: o.text });
});

test('what the line names, calculated without this package', () => {
  const { facts, send, shown } = V.order;
  assert.equal(facts.packetHash, sha(send.packet));
  assert.equal(facts.wrapHash, sha(raw(send.wrap)));
  assert.equal(facts.buyerSigKeyHash, sha(raw(send.buyerSigKey)));
  const key = raw(send.buyerJobKey);
  assert.equal(facts.buyerJobKeyId, sha(lp('j41/v2/keyid', key.subarray(0, 43), key.subarray(43))));
  assert.equal(facts.descCommit, createHmac('sha256', raw(shown.kd)).update(lp('j41/v2/desc', V.order.text)).digest('hex'));
});

test('the answer, and the keys of the hire', async () => {
  const { send, keep } = V.accept;
  const got = await openAccept({ line: V.line.text, ...send }, { kHire: h(V.order.keep.kHire), jobSecret: h(V.order.keep.jobSecret) });
  assert.equal(hex(got.s), keep.s);
  assert.deepEqual(parseAccept(send.text), { ref: V.line.ref, sellerSigKeyHash: sha(raw(send.sellerSigKey)), swrapHash: sha(raw(send.swrap)), ts: V.accept.ts });
  for (const k of ['job', 'b2s', 's2b'] as const) assert.equal(hex(got.keys[k]), V.keys[k], k);
  for (const role of ['buyer', 'seller'] as const) assert.equal(confirmTag(got.keys, role), V.keys.confirm[role]);
  assert.equal(send.confirm, V.keys.confirm.seller);
  assert.equal(hkdf('j41/v2/job', h(V.order.keep.kHire + keep.s), lp(V.line.ref)), V.keys.job);
  assert.equal(createHmac('sha256', h(V.keys.job)).update(`j41/v2/confirm${V.line.ref}seller`).digest('hex'), send.confirm);
});

function side(role: HireRole) {
  let saved: any = null;
  let ts = 0;
  const store: FrameStore = { async update(change) { const { state, result } = change(saved); saved = state; return result; } };
  const frames = new HireFrames({
    keys: jobKeys(h(V.order.keep.kHire), h(V.accept.keep.s), V.line.ref), role, signSecret: h(V[role === 'buyer' ? 'order' : 'accept'].keep.signSecret),
    otherSigKey: role === 'buyer' ? V.accept.send.sellerSigKey : V.order.send.buyerSigKey, store, now: () => ts, random: given(V.messages.random[role]),
  });
  return { frames, at: (t: number) => { ts = t; } };
}

test('the messages: sealed again to the same bytes, and opened', async () => {
  const sides = { buyer: side('buyer'), seller: side('seller') };
  const sigKey = { buyer: V.order.send.buyerSigKey, seller: V.accept.send.sellerSigKey };
  for (const [i, m] of V.messages.list.entries()) {
    const [me, other] = m.by === 'buyer' ? [sides.buyer, sides.seller] : [sides.seller, sides.buyer];
    me.at(V.messages.firstTs + i);
    const again = m.kind === 'file' ? await me.frames.sealManifest([V.file.entry]) : await me.frames.seal(m.kind, m.text, m.about ?? undefined);
    assert.deepEqual(again, { frame: m.frame, hash: m.hash, commit: m.commit }, String(i));
    const got = await other.frames.open(m.frame);
    assert.deepEqual([got.kind, got.text, got.about, got.files, got.missing, got.broken], [m.kind, m.text ?? '', m.about, m.kind === 'file' ? [V.file.entry] : null, 0, false]);
    assert.equal(hireFrameHash(m.frame), sha(m.frame));
    // The signature and the key of the message, calculated without this package.
    const o = JSON.parse(m.frame);
    const header = m.frame.slice(5, m.frame.indexOf(',"n":'));
    assert.equal(JSON.stringify(o.h), header);
    const x = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: sigKey[m.by as HireRole] }, format: 'jwk' });
    const digest = Buffer.from(sha(lp('j41/v2/hire-frame', header, Buffer.concat([raw(o.n), raw(o.c)]))), 'hex');
    assert.ok(verify(null, digest, x, raw(o.s)));
    if (m.key === null) continue;
    assert.equal(hkdf('j41/v2/msg', h(V.keys[m.by === 'buyer' ? 'b2s' : 's2b']), lp(header)), m.key);
    assert.equal(openFrameWithKey(m.frame, h(m.key), sigKey[m.by as HireRole]).text, m.text);
  }
});

test('the file: sealed again to the same bytes, and opened', async () => {
  const f = sealFile([h(V.file.content)], { name: V.file.entry.name, type: V.file.entry.type }, { random: given(V.file.random) });
  const pieces = [];
  for await (const p of f.sealed) pieces.push(p);
  assert.equal(Buffer.concat(pieces).toString('base64url'), V.file.sealed);
  assert.deepEqual(f.file(), V.file.entry);
  const out = [];
  for await (const p of openFile([raw(V.file.sealed)], V.file.entry)) out.push(p);
  assert.equal(Buffer.concat(out).toString('hex'), V.file.content);
});

test('the lines of delivery and dispute name the messages, and a shown line holds', () => {
  const find = (kind: string) => V.messages.list.find((m: any) => m.kind === kind);
  assert.equal(parseDeliver(V.deliver).delivery, find('delivery').hash);
  assert.equal(parseDispute(V.dispute).reason, find('dispute_reason').commit);
  assert.equal(buildDeliver(parseDeliver(V.deliver)), V.deliver);
  assert.equal(buildDispute(parseDispute(V.dispute)), V.dispute);
  assert.deepEqual(parseKeysLost(V.keysLost), { ref: V.line.ref, ts: 1766470100 });
  assert.equal(buildKeysLost(parseKeysLost(V.keysLost)), V.keysLost);
  const said = verifyShown(V.shown, { ref: V.line.ref, buyerSigKey: V.order.send.buyerSigKey, sellerSigKey: V.accept.send.sellerSigKey });
  assert.deepEqual([said.sender, said.kind, said.text], ['buyer', 'chat', find('chat').text]);
});

test('lines shown in a dispute: the true ones hold, and each lie has its code', () => {
  const S = JSON.parse(readFileSync(join(__dirname, 'shown-vectors.json'), 'utf8'));
  const { line, ...hire } = S.hire;
  assert.deepEqual([line, hire.ref], [V.line.text, V.line.ref], 'npx tsx scripts/make-shown-vectors.ts');
  const check = (body: any) => (body.line ? verifyShown(body.line, hire) : verifyShownOrder(line, body.order));
  for (const { what, body, says } of S.holds) assert.deepEqual(check(body), says, what);
  for (const { what, body, code } of S.refused) assert.throws(() => check(body), (e: any) => e.code === code, what);
  assert.deepEqual([S.holds.length, S.refused.length], [4, 10]);
});
