/** A sealed sale of data from the order to a complaint, and the proof that goes with the complaint. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { blake2b } from '@noble/hashes/blake2b';
import {
  buildDeliver, buildHireLine, checkSaleProof, HireFrames, jobRef, listingTermsHash, openAccept, openHirePacket, orderText, proveSale, saleKeyPair, sealAccept, sealHirePacket, showOrder, type HireSigKeys, type SaleProof, type ShownFrame,
} from '../../src/sealed-hire/index';
import { generateSealKeys } from '../../src/crypto/seal-v2/index';
import { sharedVerusLib } from '../../src/crypto/seal-v2/verus-lib';
import {
  checkContent, contentHash, fromHex, keyFitsAddress, manifestText, openDelivery, readManifest, saleSize, sealDelivery, sealedSaleTerms, type ExpectedDelivery, type Hashes, type Manifest, type SealedSaleTerms, type VerusLib,
} from '../../src/sovdata/index';
import { BUYER, changed, fixedRandom, h64, hex, refused, SELLER } from './helper';

const H: Hashes = { sha256: (b) => new Uint8Array(createHash('sha256').update(b).digest()), blake2b: (b) => blake2b(b, { dkLen: 32, personalization: 'VerusDefaultHash' }) };
const BOOK = Buffer.from('# A book\n');
const RECORD = { datasetId: 'a-book', kind: 'file' as const, fields: [], rows: 0, bytes: BOOK.length, edition: { number: 1, date: '2026-12-31', sha256: contentHash(BOOK, null, H) } };

const memory = () => { let saved: any = null; return { async update(change: any) { const { state, result } = change(saved); saved = state; return result; } }; };

interface Sold {
  line: string; packet: string; kHire: Uint8Array; ivk: Uint8Array; hire: HireSigKeys; expect: ExpectedDelivery; terms: SealedSaleTerms;
  buyer: HireFrames;
  /** The seller delivers this: the message, its line and the sealed parts. */
  deliver(content: Uint8Array, text?: string): Promise<{ frame: string; deliver: string; parts: Uint8Array[]; manifest: Manifest; shown: ShownFrame }>;
}

let lib: VerusLib;
/** From the order to the accept. `text`: what stands in the order in the place of good terms. */
async function sell(name: string, text?: (terms: object) => string): Promise<Sold> {
  const intake = await generateSealKeys(fixedRandom(`${name}/intake`)(32), { fromIAddr: SELLER, toIAddr: SELLER, index: 1 });
  let terms!: SealedSaleTerms;
  let hash = '';
  const order = await sealHirePacket({
    kind: 'data', from: BUYER, to: SELLER, intakeKey: intake.pub, random: fixedRandom(name),
    text: async ({ jobSecret }) => {
      const sealTo = hex((await saleKeyPair(jobSecret, { from: BUYER, to: SELLER })).address);
      const made = sealedSaleTerms({ v: 3, dataset: 'a-book', edition: 1, editionSha256: RECORD.edition.sha256, buy: 'whole', price: '2.5', sealTo }, RECORD, H);
      assert.ok(made.ok);
      ({ terms, hash } = made);
      return text ? text(made.terms) : orderText('data', { ...made.terms });
    },
  });
  const line = buildHireLine({
    from: BUYER, to: SELLER, service: 'My books', form: 'entry', termsHash: listingTermsHash({ name: 'My books' }), amount: '2.5', fee: '0.125', currency: 'VRSCTEST', payment: 'prepay', payTo: SELLER, sovguardToBuyer: null, sovguardToSeller: null,
    deadline: null, ts: 1766469600, ...order.facts,
  } as any);
  const got = await openHirePacket({ line, ...order.send }, [intake], 'data');
  const accept = await sealAccept({ line, buyerJobKey: order.send.buyerJobKey, kHire: got.kHire, ts: 1766469700 });
  const { keys } = await openAccept({ line, ...accept.send }, order.keep);
  const sig = { buyerSigKey: order.send.buyerSigKey, sellerSigKey: accept.send.sellerSigKey };
  const seller = new HireFrames({ keys: accept.keys, role: 'seller', signSecret: accept.keep.signSecret, otherSigKey: sig.buyerSigKey, store: memory(), now: () => 1766469800 });
  const buyer = new HireFrames({ keys, role: 'buyer', signSecret: order.keep.signSecret, otherSigKey: sig.sellerSigKey, store: memory(), now: () => 1766469900 });
  const expect = { jobHash: jobRef(line), termsHash: hash, terms, ...saleSize(terms, RECORD) };
  const { ivk } = await saleKeyPair(order.keep.jobSecret, { from: BUYER, to: SELLER });
  return {
    line, packet: order.send.packet, kHire: order.keep.kHire, ivk, hire: { ref: jobRef(line), ...sig }, expect, terms, buyer,
    async deliver(content, words) {
      const { parts, list } = sealDelivery(lib, { address: fromHex(terms.sealTo), content }, H);
      const manifest: Manifest = {
        v: 1, job: expect.jobHash, terms: hash, dataset: terms.dataset, edition: terms.edition, editionSha256: terms.editionSha256, buy: terms.buy, sealTo: terms.sealTo, rows: 0, bytes: content.length, content: terms.editionSha256, parts: list,
      };
      const { frame, hash: delivery } = await seller.seal('delivery', words ?? manifestText(manifest));
      return { frame, deliver: buildDeliver({ ref: expect.jobHash, delivery, ts: 1766469850 }), parts, manifest, shown: buyer.show(frame) };
    },
  };
}

let sold: Sold;
let first: Awaited<ReturnType<Sold['deliver']>>;
let second: typeof first;
let proof: SaleProof;
before(async () => {
  lib = await sharedVerusLib();
  sold = await sell('a sale');
  first = await sold.deliver(BOOK);
  second = await sold.deliver(BOOK);
  proof = await proveSale({ ...sold, deliver: first.deliver, delivery: first.shown }, sold.hire);
});
const fits = (sealTo: string, saleKey: string) => keyFitsAddress(lib, fromHex(sealTo), fromHex(saleKey));
/** A proof that nobody has looked at. */
const partsOf = (s: Sold, d: typeof first) => ({ saleKey: hex(s.ivk), order: showOrder({ line: s.line, packet: s.packet }, s.kHire), delivery: d.shown });
const check = (given: unknown, over: object = {}) => checkSaleProof(given, { line: sold.line, deliver: first.deliver, isNeeded: false, fits, ...over }, sold.hire);

test('a sealed sale: before paying, the buyer reads the manifest out of the sealed delivery; after it, the parts open with the key of the sale', async () => {
  const { text } = await sold.buyer.open(first.frame);
  const read = readManifest(text, sold.expect);
  assert.ok(read.ok, read.ok ? '' : read.message);
  assert.deepEqual(read.manifest, first.manifest);
  const { content } = openDelivery(lib, sold.ivk, read.manifest, first.parts, H);
  assert.deepEqual(checkContent({ terms: sold.terms, record: RECORD, manifest: read.manifest, content }, H), { ok: true, rows: 0, failures: [] });
});

test('the proof shows the order and the delivery in dispute, and brings the viewing key of this one sale', () => {
  assert.deepEqual(Object.keys(proof), ['saleKey', 'order', 'delivery']);
  assert.equal(proof.saleKey, hex(sold.ivk));
  const got = check(JSON.parse(JSON.stringify(proof)))!;
  assert.deepEqual(got.terms, sold.terms);
  assert.equal(got.saleKey, proof.saleKey);
  assert.equal(got.delivery.kind, 'delivery');
  // What the check of the data starts with.
  assert.deepEqual(readManifest(got.delivery.text, sold.expect), { ok: true, manifest: first.manifest });
  assert.deepEqual(sealedSaleTerms(got.terms, RECORD, H), { ok: true, terms: sold.terms, canonical: got.text, hash: sold.expect.termsHash });
});

test('none of the proof, or all three; and after a second delivery all three', () => {
  for (const none of [undefined, null]) {
    assert.equal(check(none), null);
    assert.throws(() => check(none, { isNeeded: true }), refused('HIRE_PROOF_NEEDED'));
  }
  const { saleKey, order, delivery } = proof;
  for (const some of [
    {}, [], 'x', 5, { saleKey }, { order, delivery }, { saleKey, order }, { saleKey, delivery }, { ...proof, more: 1 }, { ...proof, order: undefined }, { ...proof, order: { text: order.text } }, { ...proof, order: { ...order, x: '' } },
    { ...proof, order: { ...order, kd: 5 } }, { ...proof, delivery: { frame: delivery.frame, kf: delivery.kf } }, { ...proof, delivery: null }, { ...proof, delivery: [delivery] }, { ...proof, saleKey: null }, { ...proof, order: { ...order, text: 'x'.repeat(40000) } },
  ]) for (const isNeeded of [false, true]) assert.throws(() => check(some, { isNeeded }), refused('HIRE_PROOF_NEEDED'), JSON.stringify(some)?.slice(0, 60));
  assert.ok(check(proof, { isNeeded: true }));
});

test('the delivery that is shown is the one that the line in dispute names, and not the one before it', async () => {
  assert.throws(() => check(proof, { deliver: second.deliver }), refused('HIRE_DELIVERY_CHANGED'));
  const again = { ...proof, delivery: second.shown };
  assert.throws(() => check(again), refused('HIRE_DELIVERY_CHANGED'));
  assert.equal(check(again, { deliver: second.deliver, isNeeded: true })!.delivery.text, JSON.parse(second.shown.content).text);
});

test('what is shown and isn\'t what was signed, is refused', async () => {
  const { order, delivery } = proof;
  const secrets = ['a-book', proof.saleKey];
  assert.throws(() => check({ ...proof, order: { ...order, text: order.text.replace('2.5', '2.6') } }), refused('HIRE_SHOWN_WRONG', undefined, secrets));
  assert.throws(() => check({ ...proof, order: { ...order, kd: changed(order.kd) } }), refused('HIRE_SHOWN_WRONG', undefined, secrets));
  assert.throws(() => check({ ...proof, delivery: { ...delivery, content: delivery.content.replace('a-book', 'a-boot') } }), refused('HIRE_SHOWN_WRONG', undefined, secrets));
  assert.throws(() => check({ ...proof, delivery: { ...delivery, kf: changed(delivery.kf) } }), refused('HIRE_SHOWN_WRONG', undefined, secrets));
  assert.throws(() => check({ ...proof, delivery: { ...delivery, frame: 'x' } }), refused('HIRE_FRAME_FORM'));
  // Everything is right, and of another hire.
  const other = await sell('another sale');
  const theirs = await other.deliver(BOOK);
  assert.throws(() => check(proof, { line: other.line }), (e: any) => ['HIRE_SHOWN_WRONG', 'HIRE_LINE_OTHER_HIRE'].includes(e.code));
  assert.throws(() => check(partsOf(other, theirs), { line: other.line, deliver: theirs.deliver }), refused('HIRE_LINE_OTHER_HIRE'));
  assert.throws(() => check(proof, { deliver: theirs.deliver }), refused('HIRE_LINE_OTHER_HIRE'));
  // The order of one sale beside the delivery of another.
  assert.throws(() => check({ ...partsOf(other, theirs), delivery: proof.delivery }, { line: other.line }), refused('HIRE_LINE_OTHER_HIRE'));
});

test('the key has to be the one of this sale', async () => {
  const strange = hex((await saleKeyPair(fixedRandom('strange')(32), { from: BUYER, to: SELLER })).ivk);
  for (const saleKey of [strange, '', 'x', proof.saleKey.toUpperCase(), `${proof.saleKey}00`, h64('00'), h64('ff')]) assert.throws(() => check({ ...proof, saleKey }), refused('HIRE_PROOF_KEY', undefined, saleKey.length > 3 ? [saleKey] : []), saleKey);
  await assert.rejects(proveSale({ ...sold, ivk: fromHex(strange), deliver: first.deliver, delivery: first.shown }, sold.hire), refused('HIRE_PROOF_KEY'));
  await assert.rejects(proveSale({ ...sold, ivk: new Uint8Array(5), deliver: first.deliver, delivery: first.shown }, sold.hire), refused('HIRE_VALUE', 'ivk'));
  await assert.rejects(proveSale({ ...sold, deliver: second.deliver, delivery: first.shown }, sold.hire), refused('HIRE_DELIVERY_CHANGED'));
});

test('an order that holds no good terms can be shown, and then nothing can be checked and nobody is to blame', async () => {
  const cases: Array<[string, (terms: object) => string]> = [
    ['no address', ({ sealTo: _, ...terms }: any) => orderText('data', terms)],
    ['no address for data', (terms) => orderText('data', { ...terms, sealTo: 'zs1' })],
  ];
  for (const [name, text] of cases) {
    const odd = await sell(name, text);
    const d = await odd.deliver(BOOK);
    const got = checkSaleProof(await proveSale({ ...odd, deliver: d.deliver, delivery: d.shown }, odd.hire), { line: odd.line, deliver: d.deliver, isNeeded: true, fits: () => assert.fail('there is nothing to hold the key against') }, odd.hire)!;
    assert.ok(!sealedSaleTerms(got.terms, RECORD, H).ok, name);
  }
  // Other terms that aren't good, with an address: the key is still held against it.
  const priceless = await sell('no price', ({ price: _, ...terms }: any) => orderText('data', terms));
  const d = await priceless.deliver(BOOK);
  const shown = await proveSale({ ...priceless, deliver: d.deliver, delivery: d.shown }, priceless.hire);
  assert.throws(() => checkSaleProof({ ...shown, saleKey: proof.saleKey }, { line: priceless.line, deliver: d.deliver, isNeeded: false, fits }, priceless.hire), refused('HIRE_PROOF_KEY'));
});

test('a delivery whose words are no manifest can be shown, and it is for the check to say so', async () => {
  const chatty = await sold.deliver(BOOK, 'Here is your book.');
  const got = check(await proveSale({ ...sold, deliver: chatty.deliver, delivery: chatty.shown }, sold.hire), { deliver: chatty.deliver })!;
  assert.deepEqual(readManifest(got.delivery.text, sold.expect), { ok: false, code: 'MANIFEST_FORM', message: 'The seller\'s message with the delivery is no manifest.' });
});
