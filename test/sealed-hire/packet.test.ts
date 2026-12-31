/** The sealed order, the seller's answer to it, and the key that both have afterwards. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import {
  buildAccept, buildHireLine, checkAcceptParts, checkHireParts, confirmTag, deriveFromIvk, hireSecrets, jobKeys, jobRef, listingTermsHash, openAccept, openHirePacket, packetKey, parseAccept, sealAccept, sealHirePacket,
  showOrder, verifyShownOrder, type HireAnswer, type HireLineFacts, type HireParts,
} from '../../src/sealed-hire/index';
import { generateSealKeys, unwrapSecret, type SealKeyPair } from '../../src/crypto/seal-v2/index';
import { pad } from '../../src/crypto/seal-v2/primitives';
import { encodePacket, packetHeaderBytes, parsePacket, textCommit, wireHash } from '../../src/sealed-hire/format/index';
import { decodeSealPublicKey, decodeWrap, encodeSealPublicKey, wrapHash } from '../../src/contracts/wire';
import { BUYER, SELLER, changed, fixedRandom, h64, hex, refused } from './helper';

const TEXT = 'Translate the notes of 3 May. Größe: 12 €. \u{1F600}';
const lp = (...parts: Array<string | Uint8Array>) => Buffer.concat(parts.flatMap((p) => {
  const b = Buffer.from(p as any);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return [n, b];
}));

let intake: SealKeyPair;
let otherIntake: SealKeyPair;
const facts = (part: Partial<HireLineFacts> = {}) => ({
  from: BUYER, to: SELLER, service: 'Translation', termsHash: h64('1a'), amount: 3, fee: 0.15, currency: 'VRSCTEST', payment: 'prepay' as const, payTo: SELLER,
  sovguardToBuyer: 'j41' as const, sovguardToSeller: null, deadline: null, ts: 1766469600, ...part,
});

async function order(text = TEXT, name = 'order') {
  const sealed = await sealHirePacket({ text, from: BUYER, to: SELLER, intakeKey: intake.pub, random: fixedRandom(name) });
  const line = buildHireLine({ ...facts(), ...sealed.facts });
  return { ...sealed, line, ref: jobRef(line) };
}
async function answered(name = 'order') {
  const o = await order(TEXT, name);
  const a = await sealAccept({ line: o.line, buyerJobKey: o.send.buyerJobKey, kHire: o.keep.kHire, ts: 1766469700, random: fixedRandom(`${name}-accept`) });
  return { o, a };
}

before(async () => {
  intake = await generateSealKeys(fixedRandom('intake')(32), { fromIAddr: SELLER, toIAddr: SELLER, index: 1 });
  otherIntake = await generateSealKeys(fixedRandom('other-intake')(32), { fromIAddr: SELLER, toIAddr: SELLER, index: 2 });
});

test('the seller opens what the buyer sealed: a usual text, 2,000 characters of the longest kind, and none', async () => {
  for (const text of [TEXT, '€'.repeat(2000), '\u{1F600}'.repeat(1000), '', '\ufeffwith a mark at the start\r\n']) {
    const o = await order(text);
    const got = await openHirePacket({ line: o.line, ...o.send }, [otherIntake, intake]);
    assert.equal(got.text, text);
    assert.deepEqual(got.kHire, o.keep.kHire);
    assert.equal(got.ref, o.ref);
    assert.equal(got.line.service, 'Translation');
    assert.equal(o.send.buyerSigKey, Buffer.from(ed25519.getPublicKey(o.keep.signSecret)).toString('base64url'));
  }
  await assert.rejects(order('x'.repeat(2001)), refused('HIRE_TEXT_TOO_LONG'));
});

test('two orders of the same text have nothing in common, and the size of a short text isn\'t seen', async () => {
  const [a, b, c] = [await order('yes', 'a'), await order('yes', 'b'), await order('', 'c')];
  for (const k of ['hireNonce', 'descCommit', 'packetHash', 'buyerSigKeyHash', 'buyerJobKeyId', 'wrapHash'] as const) assert.notEqual(a.facts[k], b.facts[k], k);
  assert.equal(a.send.packet.length, c.send.packet.length);
});

test('a buyer who makes the secrets again from the number of the hire gets the same ones, and saves nothing', async () => {
  const derive = deriveFromIvk(fixedRandom('person')(32));
  const secretsFor = (hireNonce: string) => hireSecrets(derive, { from: BUYER, to: SELLER, hireNonce });
  const sealed = await sealHirePacket({ text: TEXT, from: BUYER, to: SELLER, intakeKey: intake.pub, secretsFor, random: fixedRandom('derived') });
  const line = buildHireLine({ ...facts(), ...sealed.facts });
  const got = await openHirePacket({ line, ...sealed.send }, [intake]);
  assert.equal(got.text, TEXT);
  const again = await secretsFor(sealed.facts.hireNonce);
  assert.deepEqual(sealed.keep, again);
  assert.deepEqual(got.kHire, again.kHire);
  const a = await sealAccept({ line, buyerJobKey: sealed.send.buyerJobKey, kHire: got.kHire, ts: 1766469700 });
  assert.deepEqual((await openAccept({ ...a.send, line }, again)).keys, a.keys);
  const other = await sealHirePacket({ text: TEXT, from: BUYER, to: SELLER, intakeKey: intake.pub, secretsFor });
  assert.notDeepEqual(other.keep.kHire, sealed.keep.kHire, 'another hire, other secrets');
  await assert.rejects(sealHirePacket({ text: TEXT, from: BUYER, to: SELLER, intakeKey: intake.pub, secretsFor: async (n) => ({ ...await secretsFor(n), signSecret: new Uint8Array(31) }) }), refused('HIRE_VALUE', 'signSecret'));
});

test('without fixed random numbers each order is another one', async () => {
  const make = () => sealHirePacket({ text: 'x', from: BUYER, to: SELLER, intakeKey: intake.pub });
  const [a, b] = [await make(), await make()];
  assert.notDeepEqual(a.keep.kHire, b.keep.kHire);
  assert.notDeepEqual(a.keep.jobSecret, a.keep.signSecret);
  assert.notDeepEqual(a.keep.jobSecret, a.keep.kHire);
});

/** One part of what Junction41 passes on, with one character changed. */
const PARTS: Array<[keyof HireParts, string]> = [
  ['packet', 'HIRE_PACKET_CHANGED'], ['wrap', 'HIRE_WRAP_CHANGED'], ['buyerJobKey', 'HIRE_BUYER_KEY_CHANGED'], ['buyerSigKey', 'HIRE_BUYER_KEY_CHANGED'],
];
for (const [part, code] of PARTS) {
  test(`changed on the way: ${part}`, async () => {
    const o = await order();
    const parts = { line: o.line, ...o.send, [part]: changed(o.send[part]) };
    await assert.rejects(openHirePacket(parts, [intake]), refused(code, undefined, [TEXT]));
    assert.throws(() => checkHireParts(parts), refused(code));
    for (const wrong of ['', 'x', undefined, `${o.send[part]}=`]) await assert.rejects(openHirePacket({ ...parts, [part]: wrong as any }, [intake]), refused(code));
    // The same part of another order, whole and valid.
    const b = await order(TEXT, 'another');
    await assert.rejects(openHirePacket({ line: o.line, ...o.send, [part]: b.send[part] }, [intake]), refused(code));
  });
}

/** One value of the line changed: the bytes no longer fit. */
const VALUES: Array<[keyof HireLineFacts, string]> = [
  ['hireNonce', 'HIRE_PACKET_CHANGED'], ['descCommit', 'HIRE_TEXT_CHANGED'], ['packetHash', 'HIRE_PACKET_CHANGED'], ['wrapHash', 'HIRE_WRAP_CHANGED'],
  ['buyerSigKeyHash', 'HIRE_BUYER_KEY_CHANGED'], ['buyerJobKeyId', 'HIRE_BUYER_KEY_CHANGED'],
];
for (const [value, code] of VALUES) {
  test(`the line names something else: ${value}`, async () => {
    const o = await order();
    const line = buildHireLine({ ...facts(), ...o.facts, [value]: changed((o.facts as any)[value]) });
    await assert.rejects(openHirePacket({ line, ...o.send }, [intake]), refused(code, undefined, [TEXT]));
  });
}

test('buyer and seller belong to the sealed key: with another one in the line it doesn\'t open', async () => {
  const o = await order();
  for (const part of [{ from: SELLER }, { to: BUYER }]) {
    await assert.rejects(openHirePacket({ line: buildHireLine({ ...facts(part), ...o.facts }), ...o.send }, [intake]), refused('HIRE_NOT_OPENED'));
  }
});

test('an order for a key that this dispatcher doesn\'t have is told apart from one that can\'t be opened', async () => {
  const o = await order();
  await assert.rejects(openHirePacket({ line: o.line, ...o.send }, [otherIntake]), refused('HIRE_OTHER_INTAKE_KEY'));
  await assert.rejects(openHirePacket({ line: o.line, ...o.send }, []), refused('HIRE_OTHER_INTAKE_KEY'));
  // The right name with the wrong secret.
  await assert.rejects(openHirePacket({ line: o.line, ...o.send }, [{ ...otherIntake, pub: intake.pub }]), refused('HIRE_NOT_OPENED'));
});

test('a buyer\'s key that nothing can be sealed for is refused when the order is opened, not at the accept', async () => {
  const o = await order();
  const pk = decodeSealPublicKey(o.send.buyerJobKey);
  for (const half of [{ ek: new Uint8Array(1184).fill(255) }, { verusAddress: new Uint8Array(43).fill(255) }]) {
    const broken = encodeSealPublicKey({ ...pk, ...half });
    const line = buildHireLine({ ...facts(), ...o.facts, buyerJobKeyId: hex(decodeSealPublicKey(broken).keyId) });
    await assert.rejects(openHirePacket({ line, ...o.send, buyerJobKey: broken }, [intake]), refused('HIRE_BUYER_KEY_UNUSABLE'), Object.keys(half)[0]);
    await assert.rejects(sealHirePacket({ text: 'x', from: BUYER, to: SELLER, intakeKey: decodeSealPublicKey(broken) }), refused('HIRE_VALUE', 'intakeKey'));
  }
});

test('a signing key that no signature can be checked with is refused before the hire is taken, and before it is paid', async () => {
  const { o, a } = await answered();
  for (const key of [new Uint8Array(32).fill(255), Uint8Array.of(1, ...new Uint8Array(31)), new Uint8Array(32)]) {
    const sig = Buffer.from(key).toString('base64url');
    const hash = createHash('sha256').update(key).digest('hex');
    const line = buildHireLine({ ...facts(), ...o.facts, buyerSigKeyHash: hash });
    await assert.rejects(openHirePacket({ line, ...o.send, buyerSigKey: sig }, [intake]), refused('HIRE_BUYER_KEY_UNUSABLE'));
    const text = buildAccept({ ...parseAccept(a.send.text), sellerSigKeyHash: hash });
    await assert.rejects(openAccept({ line: o.line, ...a.send, text, sellerSigKey: sig }, o.keep), refused('HIRE_SELLER_KEY_UNUSABLE'));
  }
});

test('the buyer opens the answer, and both have the same keys', async () => {
  const { o, a } = await answered();
  const got = await openAccept({ line: o.line, ...a.send }, o.keep);
  assert.deepEqual(got.keys, a.keys);
  assert.deepEqual(got.s, a.keep.s);
  assert.equal(got.ts, 1766469700);
  assert.equal(a.send.sellerSigKey, Buffer.from(ed25519.getPublicKey(a.keep.signSecret)).toString('base64url'));
  assert.equal(parseAccept(a.send.text).ref, o.ref);
  assert.deepEqual(checkAcceptParts(o.ref, a.send), parseAccept(a.send.text));
  assert.deepEqual(jobKeys(o.keep.kHire, got.s, o.ref), got.keys);
  assert.notDeepEqual(got.keys.b2s, got.keys.s2b);
});

const ANSWER: Array<[keyof HireAnswer, string]> = [['swrap', 'HIRE_SWRAP_CHANGED'], ['sellerSigKey', 'HIRE_SELLER_KEY_CHANGED'], ['confirm', 'HIRE_KEYS_DIFFER']];
for (const [part, code] of ANSWER) {
  test(`changed in the answer: ${part}`, async () => {
    const { o, a } = await answered();
    const { a: other } = await answered('another');
    for (const wrong of [changed(a.send[part]), other.send[part], '', undefined]) {
      await assert.rejects(openAccept({ line: o.line, ...a.send, [part]: wrong as any }, o.keep), refused(code));
    }
  });
}

test('an answer for another hire, or one made by somebody who couldn\'t open the order, isn\'t taken', async () => {
  const { o, a } = await answered();
  const { a: other } = await answered('another');
  await assert.rejects(openAccept({ line: o.line, ...other.send }, o.keep), refused('HIRE_ACCEPT_OTHER_HIRE'));
  assert.throws(() => checkAcceptParts(o.ref, other.send), refused('HIRE_ACCEPT_OTHER_HIRE'));
  // Junction41 has all that is passed on, but not what the order was sealed with.
  const guess = await sealAccept({ line: o.line, buyerJobKey: o.send.buyerJobKey, kHire: fixedRandom('guess')(32), ts: 1766469700 });
  await assert.rejects(openAccept({ line: o.line, ...guess.send }, o.keep), refused('HIRE_KEYS_DIFFER'));
  // The buyer's own secret of another hire.
  const b = await order(TEXT, 'another');
  await assert.rejects(openAccept({ line: o.line, ...a.send }, b.keep), refused('HIRE_VALUE', 'jobSecret'));
  await assert.rejects(sealAccept({ line: o.line, buyerJobKey: b.send.buyerJobKey, kHire: o.keep.kHire, ts: 1 }), refused('HIRE_BUYER_KEY_CHANGED'));
});

test('with a stolen intake key and everything that Junction41 has, the key of the hire isn\'t found', async () => {
  const { o, a } = await answered();
  const stolen = await openHirePacket({ line: o.line, ...o.send }, [intake]);
  assert.equal(stolen.text, TEXT, 'the order itself is open to the thief: that is known');
  const line = stolen.line;
  for (const purpose of ['hire-intake', 'hire-accept']) for (const ref of [o.ref, line.hireNonce]) {
    await assert.rejects(unwrapSecret(decodeWrap(a.send.swrap), intake, {
      jobRef: ref, senderIAddr: SELLER, recipientIAddr: BUYER, recipientKeyId: intake.pub.keyId, purpose,
    }));
  }
  const known = [stolen.kHire, new Uint8Array(32), ...[o.ref, line.hireNonce, line.wrapHash, line.descCommit, wrapHash(a.send.swrap)].map((h) => Uint8Array.from(Buffer.from(h, 'hex')))];
  for (const s of known) assert.notEqual(confirmTag(jobKeys(stolen.kHire, s, o.ref), 'seller'), a.send.confirm);
});

test('the keys are the ones that the plan names, calculated another way', async () => {
  const { o, a } = await answered();
  const hkdf = (salt: string, ikm: Uint8Array, info: Uint8Array) => hex(new Uint8Array(hkdfSync('sha256', ikm, salt, info, 32)));
  const kJob = Buffer.from(hkdf('j41/v2/job', Buffer.concat([o.keep.kHire, a.keep.s]), lp(o.ref)), 'hex');
  assert.equal(hex(a.keys.job), kJob.toString('hex'));
  assert.equal(hex(a.keys.b2s), hkdf('j41/v2/dir/b2s', kJob, lp('j41-seal-v2')));
  assert.equal(hex(a.keys.s2b), hkdf('j41/v2/dir/s2b', kJob, lp('j41-seal-v2')));
  for (const role of ['buyer', 'seller'] as const) {
    assert.equal(confirmTag(a.keys, role), createHmac('sha256', kJob).update(`j41/v2/confirm${o.ref}${role}`).digest('hex'));
  }
  assert.equal(hex(packetKey(o.keep.kHire, o.facts.hireNonce)), hkdf('j41/v2/packet', o.keep.kHire, lp(o.facts.hireNonce)));
  assert.throws(() => confirmTag(a.keys, 'judge' as any), refused('HIRE_VALUE', 'role'));
  assert.throws(() => jobKeys(o.keep.kHire.subarray(1), a.keep.s, o.ref), refused('HIRE_VALUE', 'kHire'));
  assert.throws(() => jobKeys(o.keep.kHire, a.keep.s, 'x'), refused('HIRE_VALUE', 'job'));
});

test('either side can show the text of the order, and anybody checks it against the signed line', async () => {
  const o = await order();
  const shown = showOrder({ line: o.line, packet: o.send.packet }, o.keep.kHire);
  assert.deepEqual(verifyShownOrder(o.line, shown), { ref: o.ref, text: TEXT });
  assert.equal(o.facts.descCommit, createHmac('sha256', Buffer.from(shown.kd, 'base64url')).update(lp('j41/v2/desc', TEXT)).digest('hex'));
  assert.throws(() => verifyShownOrder(o.line, { ...shown, text: `${TEXT} ` }), refused('HIRE_SHOWN_WRONG', undefined, [TEXT]));
  assert.throws(() => verifyShownOrder(o.line, { ...shown, kd: changed(shown.kd) }), refused('HIRE_SHOWN_WRONG'));
  // A longer key of the same bytes and a zero would give the same HMAC.
  const longer = Buffer.concat([Buffer.from(shown.kd, 'base64url'), Buffer.alloc(1)]).toString('base64url');
  assert.throws(() => verifyShownOrder(o.line, { ...shown, kd: longer }), refused('HIRE_SHOWN_WRONG'));
  const b = await order(TEXT, 'another');
  assert.throws(() => verifyShownOrder(b.line, shown), refused('HIRE_SHOWN_WRONG'));
  assert.throws(() => showOrder({ line: o.line, packet: o.send.packet }, b.keep.kHire), refused('HIRE_NOT_OPENED'));
  assert.throws(() => showOrder({ line: o.line, packet: b.send.packet }, o.keep.kHire), refused('HIRE_PACKET_CHANGED'));
});

test('a short text can\'t be guessed from the line', async () => {
  const o = await order('yes');
  for (const kd of ['', '\0'.repeat(32), o.facts.hireNonce]) assert.notEqual(createHmac('sha256', kd).update(lp('j41/v2/desc', 'yes')).digest('hex'), o.facts.descCommit);
  assert.ok(!o.line.includes(createHash('sha256').update('yes').digest('hex')));
});

test('a packet in another form is refused, although the buyer signed its hash', async () => {
  const o = await order();
  const p = JSON.parse(o.send.packet);
  const forms = [
    JSON.stringify({ ...p, note: 1 }), JSON.stringify({ c: p.c, h: p.h, n: p.n }), ` ${o.send.packet}`, o.send.packet.replace('"h":', '"h":{},"h":'), 'null', '[]', '{', JSON.stringify({ ...p, h: { ...p.h, v: 3 } }),
    JSON.stringify({ ...p, h: { ...p.h, suite: 'j41-seal-v3' } }), JSON.stringify({ ...p, c: p.c.slice(4) }), JSON.stringify({ ...p, n: `${p.n}A` }), JSON.stringify({ ...p, h: { ...p.h, intakeKey: 'x' } }),
  ];
  for (const packet of forms) {
    const line = buildHireLine({ ...facts(), ...o.facts, packetHash: createHash('sha256').update(packet).digest('hex') });
    await assert.rejects(openHirePacket({ line, ...o.send, packet }, [intake]), refused('HIRE_PACKET_FORM'), packet.slice(0, 60));
  }
});

test('the terms of a listing have one hash, in whatever order its fields come', () => {
  const entry = { name: 'Translation', pricing: [{ price: 3, currency: 'VRSCTEST' }], refund: { percent: 50 } };
  assert.equal(listingTermsHash(entry), createHash('sha256').update('{"name":"Translation","pricing":[{"currency":"VRSCTEST","price":3}],"refund":{"percent":50}}').digest('hex'));
  assert.equal(listingTermsHash({ refund: { percent: 50 }, pricing: [{ currency: 'VRSCTEST', price: 3 }], name: 'Translation' }), listingTermsHash(entry));
  assert.notEqual(listingTermsHash({ ...entry, refund: { percent: 100 } }), listingTermsHash(entry));
  for (const wrong of [null, 'x', [entry], { a: undefined }, { a: NaN }]) assert.throws(() => listingTermsHash(wrong), refused('HIRE_VALUE', 'Terms'));
});

test('a buyer with a program of their own: a longer text, or bytes that aren\'t text, are refused when opened', async () => {
  const o = await order();
  const made = (content: Uint8Array) => {
    const p = parsePacket(o.send.packet);
    const kd = fixedRandom('kd')(32);
    const ct = xchacha20poly1305(packetKey(o.keep.kHire, o.facts.hireNonce), p.nonce, packetHeaderBytes(p.header)).encrypt(pad(Buffer.concat([kd, content])));
    const packet = encodePacket({ ...p, ct });
    const line = buildHireLine({ ...facts(), ...o.facts, packetHash: wireHash(packet), descCommit: textCommit(kd, content) });
    return openHirePacket({ line, ...o.send, packet }, [intake]);
  };
  assert.equal((await made(Buffer.from('x'.repeat(2000)))).text.length, 2000);
  await assert.rejects(made(Buffer.from('x'.repeat(2001))), refused('HIRE_TEXT_TOO_LONG'));
  await assert.rejects(made(Buffer.from('x'.repeat(8193))), refused('HIRE_ORDER_TOO_LARGE'), 'whatever its kind is, and for whoever only shows it');
  await assert.rejects(made(Uint8Array.of(0xc3, 0x28)), refused('HIRE_PACKET_FORM'));
});
