/** Data and skills are hired sealed too: what they cost, the order, the look at what the seller sealed before anything is paid, and the complaint. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUYER_HIRE_ERROR_CODES, BuyerHireError } from '../../src/browser-hire/errors';
import type { BuyerHire } from '../../src/browser-hire/hire';
import { makeOrder } from '../../src/browser-hire/order';
import { askSale, readSale, type Sale, type SaleItem } from '../../src/browser-hire/sale';
import { sharedVerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { offerHash, readOffer } from '../../src/offers/index';
import { checkSaleProof, hireSecrets, parseHireLine, PRICE_ANSWERS, saleKeyPair } from '../../src/sealed-hire/index';
import { fromHex, keyFitsAddress, toHex, type Question } from '../../src/sovdata/index';
import { packageFault } from '../../src/sovskills/index';
import { CONTENT, DataMarket, H, LINES, pageOf } from './data-market';
import { all, derive, ivk, open, refused } from './hires';
import { NOW } from './people';

const TOP: Question = { buy: 'rows', where: [{ field: 'rank', op: 'lte', value: 7 }], sort: { field: 'rank', dir: 'desc' }, limit: 5 };
const market = async (name?: string) => new DataMarket(name).open();
const page = (m: DataMarket, id: Parameters<typeof pageOf>[1], part: object = {}) => pageOf(m.seller.id, id, part);
/** The price of some rows, with the question and its answer on the way. */
async function priceOf(m: DataMarket, item: SaleItem, question: Question = TOP): Promise<Sale> {
  const from = m.read();
  const { send, keep } = await askSale({ from, item, question });
  return readSale({ from, item, question, answer: await m.counts(send), keep });
}
/** Ordered, sealed by the seller, and open at the buyer, who has read the messages. */
async function sealed(m: DataMarket, sale: Sale, how: Partial<Parameters<DataMarket['seals']>[0]> = {}) {
  await m.orders(sale);
  const text = await m.taken();
  const is = await m.seals({ text, ...how });
  const hire = await open(m, { kind: 'data' });
  await hire.look(m.job(), m.keys);
  await all(m, hire);
  return { hire, text, is };
}

test('a seller of data or skills has no price for all of it, and has to say that their program can', async () => {
  const m = await market();
  const s = m.read();
  assert.deepEqual([s.kind, s.amount, s.fee, s.currency, s.readsMore, s.helpers], ['data', null, null, 'VRSCTEST', false, null]);
  assert.throws(() => m.read(['hire-1', 'job-4', 'computer-1', 'model-1']), refused('SELLER_NOT_YET', 'data-1'));
  m.entry = { ...m.entry, status: 'inactive' };
  assert.throws(() => m.read(), refused('SELLER_LISTING'));

  // The offers of data and skills as a node gives them back: they name a catalog, and no price.
  const { offers } = JSON.parse(readFileSync(join(__dirname, '../fixtures/offers-from-a-node.json'), 'utf8'));
  for (const kind of ['data', 'skill']) {
    const offer = readOffer(offers[kind]);
    assert.ok(offer.ok);
    const order = m.order({ form: 'offer', service: offer.offer.id, value: offers[kind], termsHash: offerHash(offers[kind]), reads: ['data-1'] });
    const read = m.read([], { service: offer.offer.id, order });
    assert.deepEqual([read.service, read.kind, read.form, read.amount], [offer.offer.id, 'data', 'offer', null]);
  }
});

test('a whole dataset and a skill: the price stands in the catalog, and the order holds the terms with an address out of the same hire', async () => {
  for (const [id, lines] of [['guide', ['Dataset: guide', 'Edition: 3', 'Buy: the whole dataset', 'Price: 2.5']], ['tidy-notes', ['Skill: tidy-notes', 'Edition: 3', 'Buy: this edition', 'Price: 2.5']]] as const) {
    const m = await market();
    const sale = readSale({ from: m.read(), item: page(m, id) });
    assert.deepEqual([sale.amount, sale.fee, sale.currency, sale.rows, sale.bytes, sale.lines], ['2.5', '0.125', 'VRSCTEST', 0, CONTENT[id].length, lines]);
    const line = await m.orders(sale);
    const is = parseHireLine(line);
    assert.deepEqual([line.startsWith('J41-JOB|v:3|'), is.amount, is.fee, is.currency, is.service], [true, '2.5', '0.125', 'VRSCTEST', 'Films and more']);
    assert.ok(!JSON.stringify(m.body).includes(id), 'nobody between the two reads what is bought');
    const terms = JSON.parse(await m.taken());
    const { jobSecret } = await hireSecrets(derive, is);
    const { address } = await saleKeyPair(jobSecret, is);
    assert.deepEqual(terms, { v: 3, dataset: id, edition: 3, editionSha256: sale.record.edition.sha256, buy: 'whole', price: '2.5', sealTo: toHex(address) });
  }
});

test('some rows: the seller\'s program says how many fit, and the terms hold what it said', async () => {
  const m = await market();
  const item = page(m, 'movies');
  const sale = await priceOf(m, item);
  const bytes = LINES.slice(2, 7).reduce((n, l) => n + l.length + 1, 0);
  assert.deepEqual([sale.rows, sale.bytes, sale.amount, sale.fee], [5, bytes, '0.005', '0.00025']);
  assert.ok(sale.lines.includes('Rows: 5') && sale.lines.includes(`Size: ${bytes} bytes`));
  await m.orders(sale);
  const { sealTo: _, ...terms } = JSON.parse(await m.taken());
  assert.deepEqual(terms, { v: 3, dataset: 'movies', edition: 3, editionSha256: item.edition!.sha256, ...TOP, rows: 5, bytes, price: '0.001' });

  const from = m.read();
  assert.throws(() => readSale({ from, item, question: TOP }), refused('SALE_NOT_COUNTED'));
  const { send, keep } = await askSale({ from, item, question: TOP });
  assert.ok(!JSON.stringify(send).includes('rank'));
  // The seller's reasons come through as they are, with their words.
  for (const code of Object.keys(PRICE_ANSWERS) as Array<keyof typeof PRICE_ANSWERS>) {
    const answer = await m.counts(send, { code });
    assert.throws(() => readSale({ from, item, question: TOP, answer, keep }), (e: any) => e instanceof BuyerHireError && e.code === code && e.message === PRICE_ANSWERS[code]);
    assert.ok(BUYER_HIRE_ERROR_CODES.includes(code));
  }
  // An answer that can't be right, one for another question, and one of another edition.
  const wrong = await m.counts(send, { rows: 6, bytes: 200, editionSha256: item.edition!.sha256 });
  assert.throws(() => readSale({ from, item, question: TOP, answer: wrong, keep }), refused('HIRE_ANSWER_WRONG'));
  const other = await askSale({ from, item, question: TOP });
  const theirs = await m.counts(other.send);
  assert.throws(() => readSale({ from, item, question: TOP, answer: theirs, keep }), refused('HIRE_ANSWER_NOT_OPENED'));
  const right = await m.counts(send);
  assert.throws(() => readSale({ from, item: { ...item, edition: { ...item.edition!, sha256: 'ab'.repeat(32) } }, question: TOP, answer: right, keep }), refused('HIRE_ANSWER_WRONG'));
});

test('what isn\'t sold now is refused before there is an order: Junction41 couldn\'t say it', async () => {
  const m = await market();
  const from = m.read();
  const no = (code: string, id: Parameters<typeof pageOf>[1], part: object, question?: Question, field?: string) => {
    const item = page(m, id, part);
    assert.throws(() => readSale({ from, item, question }), refused(code, field), `${code} ${JSON.stringify(part)}`);
  };
  for (const catalogState of ['pending', 'refused', 'unreachable', 'legacy', undefined]) no('SALE_NOT_LISTED', 'guide', { catalogState });
  no('SALE_NOT_LISTED', 'movies', { edition: null });
  for (const free of [true, undefined, null]) no('SALE_FREE', 'tidy-notes', { free });
  no('SALE_NOT_SOLD_SO', 'guide', { wholePrice: null });
  no('SALE_NOT_SOLD_SO', 'movies', { pricing: null }, TOP);
  no('SALE_NOT_SOLD_SO', 'guide', { pricing: { currency: 'VRSCTEST', amount: '1' } }, TOP);
  no('SALE_NOT_SOLD_SO', 'movies', {}, { buy: 'all' } as never);
  no('SALE_QUESTION', 'movies', {}, { ...TOP, where: [{ field: 'nobody', op: 'eq', value: 1 }] } as Question);
  no('SALE_TOO_LARGE', 'guide', { bytes: 104857601 });
  assert.equal(readSale({ from, item: page(m, 'guide', { bytes: 104857600 }) }).bytes, 104857600);
  no('SALE_FACTS_WRONG', 'guide', { seller: m.buyer.id }, undefined, 'seller');
  no('SALE_FACTS_WRONG', 'guide', { bytes: '9' }, undefined, 'bytes');
  no('SALE_FACTS_WRONG', 'movies', { rows: -1 }, undefined, 'bytes');
  no('SALE_FACTS_WRONG', 'guide', { datasetId: '' }, undefined, 'datasetId');
  no('SALE_FACTS_WRONG', 'guide', { datasetId: 'default' }, undefined, 'terms');
  no('SALE_FACTS_WRONG', 'guide', { kind: 'film' }, undefined, 'kind');
  no('SALE_FACTS_WRONG', 'movies', { fields: null }, undefined, 'kind');
  no('SALE_FACTS_WRONG', 'movies', { fields: [null] }, undefined, 'kind');
  no('SALE_FACTS_WRONG', 'guide', { edition: { number: 0, sha256: 'ab'.repeat(32), rowsRoot: null } }, undefined, 'edition');
  no('SALE_FACTS_WRONG', 'guide', { edition: { number: 1, sha256: 'AB', rowsRoot: null } }, undefined, 'edition');
  for (const amount of ['0', '-1', '2.50', 2.5]) no('SALE_FACTS_WRONG', 'guide', { wholePrice: { currency: 'VRSCTEST', amount } }, undefined, 'terms');
  assert.throws(() => readSale({ from, item: null as never }), refused('SALE_FACTS_WRONG', 'seller'));
  assert.throws(() => readSale({ from: { ...from, kind: 'work' }, item: page(m, 'guide') }), refused('SALE_OTHER_LISTING'));
  await assert.rejects(askSale({ from, item: page(m, 'movies'), question: { buy: 'whole' } }), refused('SALE_QUESTION'));
  await assert.rejects(askSale({ from, item: page(m, 'movies', { catalogState: 'pending' }), question: TOP }), refused('SALE_NOT_LISTED'));
});

test('the order is in the coin of the chain, however the catalog spells it, and a price in another currency is refused', async () => {
  const m = await market();
  const from = m.read();
  const of = (currency: unknown, network: 'verus' | 'verustest' = 'verustest') => readSale({ from: { ...from, network }, item: page(m, 'guide', { wholePrice: { currency, amount: '2.5' } }) }).currency;
  assert.deepEqual([of('VRSC'), of('vrsctest'), of('VRSCTEST'), of('VRSCTEST', 'verus')], ['VRSCTEST', 'VRSCTEST', 'VRSCTEST', 'VRSC']);
  for (const currency of ['tUSD', '', undefined, 5]) assert.throws(() => of(currency), refused('SELLER_PRICE', 'currency'));
  await assert.rejects(askSale({ from, item: page(m, 'movies', { pricing: { currency: 'tUSD', amount: '0.001' } }), question: TOP }), refused('SELLER_PRICE', 'currency'));
});

test('an order for data is made of a sale and of nothing else, and no other order is', async () => {
  const m = await market();
  const from = m.read();
  const sale = readSale({ from, item: page(m, 'guide') });
  const make = (part: object) => makeOrder({ derive, keyNumber: 11, buyer: m.buyer.id, from, sovguardToBuyer: null, sovguardToSeller: null, now: NOW, ...part });
  for (const [field, value] of [['text', 'Hello'], ['text', ''], ['amount', '3']] as const) await assert.rejects(make({ sale, [field]: value }), refused('HIRE_VALUE', field));
  await assert.rejects(make({ sale, helpers: true }), refused('HELPERS_NOT_OFFERED'));
  await assert.rejects(make({ text: 'The guide, please.' }), refused('SALE_OTHER_LISTING'));
  await assert.rejects(make({ sale, from: { ...from, kind: 'work', amount: '1', fee: '0.05' } }), refused('SALE_OTHER_LISTING'));
  await assert.rejects(make({ sale: { ...sale, terms: { ...sale.terms, edition: 4 } } }), refused('HIRE_SALE_RECORD'));
  await assert.rejects(make({ sale: { ...sale, terms: { ...sale.terms, price: '0' } } }), refused('HIRE_SALE_TERMS'));
  assert.equal(parseHireLine((await make({ sale: { ...sale, amount: '0.1' } })).line).amount, '2.5', 'the terms say what is paid');
});

test('nothing is paid before the sealed data was held against the order', async () => {
  const m = await market();
  const { hire, is } = await sealed(m, readSale({ from: m.read(), item: page(m, 'guide') }));
  assert.deepEqual([hire.kind, hire.sale!.dataset, hire.sale!.edition, hire.order], ['data', 'guide', 3, JSON.stringify(is.terms, Object.keys(is.terms).sort())]);
  const record = page(m, 'guide');
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('SALE_UNCHECKED'));
  assert.deepEqual(await hire.checkSale(m.job(), m.keys, { record: record as never, stored: is.stored }), is.manifest);
  assert.deepEqual(await hire.toPay(m.job(), m.keys), { payTo: m.seller.id, amount: '2.5', fee: '0.125', currency: 'VRSCTEST' });

  // Another delivery after the look: that one wasn't looked at.
  const before = m.delivered;
  await m.seals({ text: hire.order! });
  await all(m, hire);
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('SALE_UNCHECKED'));
  m.delivered = before;
  assert.ok(await hire.toPay(m.job(), m.keys));

  // What Junction41 has isn't what the list names. A look that fails takes the one before it back.
  const bad = [[], [...is.stored, is.stored[0]], [{ ...is.stored[0], no: 2 }], [{ ...is.stored[0], bytes: is.stored[0].bytes + 1 }], [{ ...is.stored[0], sha256: 'ab'.repeat(32) }], [{ ...is.stored[0], sha256: undefined }], null];
  for (const stored of bad) {
    await assert.rejects(hire.checkSale(m.job(), m.keys, { record: record as never, stored: stored as never }), refused('HIRE_SALE_PARTS'), JSON.stringify(stored));
    await assert.rejects(hire.toPay(m.job(), m.keys), refused('SALE_UNCHECKED'));
  }
  // The record of the edition of now, once the seller has a newer one.
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: { ...record, edition: { ...record.edition!, number: 4 } } as never, stored: is.stored }), refused('HIRE_SALE_RECORD'));
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: { ...record, edition: { ...record.edition!, sha256: 'ab'.repeat(32) } } as never, stored: is.stored }), refused('HIRE_SALE_RECORD'), 'the same number with other content');
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: page(m, 'movies') as never, stored: is.stored }), refused('HIRE_SALE_TERMS'));
});

test('what the seller sealed and isn\'t what was ordered, is not paid', async () => {
  for (const [manifest, why] of [
    [{ rows: 4 }, 'MANIFEST_ROWS'], [{ bytes: 3 }, 'MANIFEST_BYTES'], [{ sealTo: 'ab'.repeat(43) }, 'MANIFEST_ADDRESS'], [{ terms: 'ab'.repeat(32) }, 'MANIFEST_TERMS'], [{ job: 'ab'.repeat(32) }, 'MANIFEST_JOB'], [{ edition: 2 }, 'MANIFEST_TERMS'], [{ parts: [] }, 'MANIFEST_PARTS'],
  ] as const) {
    const m = await market();
    const { hire, is } = await sealed(m, await priceOf(m, page(m, 'movies')), { manifest: manifest as never });
    await assert.rejects(hire.checkSale(m.job(), m.keys, { record: page(m, 'movies') as never, stored: is.stored }), refused('HIRE_SALE_LIST', why));
    await assert.rejects(hire.toPay(m.job(), m.keys), refused('SALE_UNCHECKED'));
  }
  const m = await market();
  await m.orders(readSale({ from: m.read(), item: page(m, 'guide') }));
  await m.taken();
  const hire = await open(m, { kind: 'data' });
  await assert.rejects(hire.checkSale({ ...m.job(), sealed: { ...m.job().sealed, accept: null }, payment: { address: null } }, m.keys, { record: page(m, 'guide') as never, stored: [] }), refused('ACCEPT_PENDING'));
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: page(m, 'guide') as never, stored: [] }), refused('DELIVERY_NONE'));
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('DELIVERY_NONE'));
  await m.sends('Here it is.');
  await all(m, hire);
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: page(m, 'guide') as never, stored: [] }), refused('HIRE_SALE_LIST', 'MANIFEST_FORM'));
});

test('a sale that is opened as another kind says so, and is never paid like one', async () => {
  const m = await market();
  await sealed(m, readSale({ from: m.read(), item: page(m, 'guide') }));
  for (const kind of [undefined, 'work', 'model', 'computer'] as const) await assert.rejects(open(m, { kind }), refused('HIRE_VIEW_DIFFERS', 'the kind'), kind);
});

test('once it is paid, the parts open in the browser with the key of the hire, in every browser of this person', async () => {
  const cases = [
    { id: 'guide', sale: async (m: DataMarket) => readSale({ from: m.read(), item: page(m, 'guide') }), rows: 0 },
    { id: 'tidy-notes', sale: async (m: DataMarket) => readSale({ from: m.read(), item: page(m, 'tidy-notes') }), rows: 0 },
    { id: 'movies', sale: async (m: DataMarket) => readSale({ from: m.read(), item: page(m, 'movies') }), rows: LINES.length },
    { id: 'movies', sale: async (m: DataMarket) => priceOf(m, page(m, 'movies')), rows: 5 },
  ] as const;
  for (const { id, sale, rows } of cases) {
    const m = await market();
    const { is } = await sealed(m, await sale(m));
    const hire = await open(m, { kind: 'data' });
    await hire.look(m.job(), m.keys);
    await all(m, hire);
    const given = { record: page(m, id) as never, parts: is.parts, h: H, packageFault };
    await assert.rejects(hire.openSale(m.job(), m.keys, given), refused('SALE_NOT_THERE'));
    m.released();
    const { content, check, manifest } = await hire.openSale(m.job(), m.keys, given);
    assert.deepEqual([check, manifest], [{ ok: true, rows, failures: [] }, is.manifest], id);
    if (rows !== 5) assert.deepEqual(content, CONTENT[id]);
    else assert.deepEqual(Buffer.from(content).toString().trim().split('\n').map((l) => JSON.parse(l).rank), [7, 6, 5, 4, 3]);
    await assert.rejects(hire.openSale(m.job(), m.keys, { ...given, parts: is.parts.map((p) => p.map((b, i) => (i === 9 ? b ^ 1 : b))) }), { code: 'SEAL_WIRE' });
  }
});

test('data that isn\'t what the list said shows once it is open, and the check says what is wrong', async () => {
  const m = await market();
  const { hire, is } = await sealed(m, readSale({ from: m.read(), item: page(m, 'guide') }), { content: new TextEncoder().encode('# A quiz!\n').subarray(0, CONTENT.guide.length) });
  await hire.checkSale(m.job(), m.keys, { record: page(m, 'guide') as never, stored: is.stored });
  m.released();
  const { check } = await hire.openSale(m.job(), m.keys, { record: page(m, 'guide') as never, parts: is.parts, h: H });
  assert.deepEqual([check.ok, check.failures.map((f) => f.code)], [false, ['CONTENT_HASH', 'EDITION_HASH']]);
});

/** Paid and opened, so that somebody can complain. */
async function bought(): Promise<{ m: DataMarket; hire: BuyerHire; text: string }> {
  const m = await market();
  const { hire, text } = await sealed(m, readSale({ from: m.read(), item: page(m, 'guide') }));
  m.released();
  return { m, hire, text };
}

test('a complaint goes with the whole proof or without one, and data that came a second time only with it', async () => {
  const { m, hire, text } = await bought();
  const lib = await sharedVerusLib();
  const fits = (sealTo: string, saleKey: string) => keyFitsAddress(lib, fromHex(sealTo), fromHex(saleKey));
  const { sellerSigKey } = m.job().sealed!.accept!;
  const checked = (proof: unknown, isNeeded = false) => checkSaleProof(proof, { line: hire.line, deliver: m.delivered!.text, isNeeded, fits }, { ref: hire.ref, buyerSigKey: m.body!.buyerSigKey, sellerSigKey });
  const { commit } = await hire.say({ kind: 'dispute_reason', text: 'It is empty.' });

  assert.deepEqual(hire.dispute(m.job(), { commit }).more, {});
  const proof = await hire.saleProof(m.job(), m.keys);
  const step = hire.dispute(m.job(), { commit, proof });
  assert.deepEqual([Object.keys(proof), step.more, step.action], [['saleKey', 'order', 'delivery'], { proof }, 'dispute']);
  assert.ok(!step.text!.includes(proof.saleKey), 'it isn\'t signed');
  const { terms, text: order } = checked(proof)!;
  assert.deepEqual([order, terms!.dataset], [text, 'guide']);
  const { jobSecret } = await hireSecrets(derive, hire.facts);
  const secrets = [toHex(jobSecret), toHex(ivk)];
  for (const secret of secrets) assert.ok(!JSON.stringify(proof).includes(secret));

  // The seller sent it again: the proof is of that delivery.
  await m.seals({ text });
  m.sale.deliveryNumber = 2;
  await all(m, hire);
  assert.throws(() => hire.dispute(m.job(), { commit }), refused('HIRE_PROOF_NEEDED'));
  assert.throws(() => checked(proof, true), refused('HIRE_DELIVERY_CHANGED'));
  const second = await hire.saleProof(m.job(), m.keys);
  assert.ok(checked(second, true));
  assert.deepEqual(hire.dispute(m.job(), { commit: null, proof: second }).more, { proof: second });
});

test('nobody works on data, so there is no more time, no higher price and no sending back', async () => {
  const { m, hire } = await bought();
  const can = (status: string) => (['send_back', 'complete', 'dispute', 'dispute_withdraw', 'rework_accept', 'cancel', 'end', 'time', 'budget'] as const).filter((step) => hire.can(step, { ...m.job(), status }));
  assert.deepEqual(['delivered', 'in_progress', 'disputed', 'paused', 'rework'].map(can), [['complete', 'dispute'], ['dispute'], ['dispute_withdraw'], ['dispute'], []]);
  assert.match(hire.complete(m.job(), m.keys).text!, /^J41-COMPLETE\|/);
});

test('a hire of another kind has nothing of a sale', async () => {
  const { ordered } = await import('./hires');
  const m = await ordered();
  await m.taken();
  m.paid();
  const hire = await open(m);
  await hire.look(m.job(), m.keys);
  assert.equal(hire.sale, null);
  await assert.rejects(hire.checkSale(m.job(), m.keys, { record: page(new DataMarket(), 'guide') as never, stored: [] }), refused('HIRE_VALUE', 'kind'));
  await assert.rejects(hire.openSale(m.job(), m.keys, { record: page(new DataMarket(), 'guide') as never, parts: [], h: H }), refused('HIRE_VALUE', 'kind'));
  await assert.rejects(hire.saleProof(m.job(), m.keys), refused('HIRE_VALUE', 'kind'));
  assert.throws(() => hire.dispute(m.job(), { commit: null, proof: {} as never }), refused('HIRE_VALUE', 'proof'));
});
