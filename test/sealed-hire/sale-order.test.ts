/** The seller's program holds the sealed order of a sale against its own catalog and its own rows, before it delivers: that is its only look at the price. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildHireLine, checkSaleOrder, extraKey, listingTermsHash, orderText, saleKeyPair, SealedHireError, sshPublicKey, type SaleOffered } from '../../src/sealed-hire/index';
import { SALE_DECLINE_REASONS } from '../../src/client/index';
import { sharedVerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { MAX_SALE_BYTES } from '../../src/sovdata/index';
import { BUYER, fixedRandom, h64, hex, SELLER } from './helper';

const FIELDS = [{ name: 'rank', type: 'number' as const }, { name: 'title', type: 'string' as const }];
const coin = (amount: string, currency = 'VRSCTEST') => ({ currency, amount });
const MOVIES: SaleOffered = {
  datasetId: 'movies', kind: 'rows', fields: FIELDS, rows: 25_000, bytes: 900_000, pricing: coin('0.001'), wholePrice: coin('12.5'), status: 'active', edition: { number: 3, sha256: h64('ab'), rowsRoot: h64('cd') },
};
const GUIDE: SaleOffered = { datasetId: 'guide', kind: 'file', fields: [], rows: 0, bytes: 5000, wholePrice: coin('2'), status: 'active', edition: { number: 1, sha256: h64('a1') } };
const SKILL: SaleOffered = { datasetId: 'tidy-notes', kind: 'package', fields: [], rows: 0, bytes: 700, wholePrice: coin('1.5'), status: 'active', format: 'skill-md', filesSha256: h64('f1'), edition: { number: 2, sha256: h64('a2') } };
const CATALOG = [MOVIES, GUIDE, SKILL];

const sealTo = (async () => hex((await saleKeyPair(fixedRandom('job')(32), { from: BUYER, to: SELLER })).address))();
const lineOf = (amount: string, more: object = {}) => buildHireLine({
  from: BUYER, to: SELLER, service: 'data', form: 'offer', termsHash: h64('0f'), hireNonce: h64('01'), descCommit: h64('02'), packetHash: h64('03'), buyerSigKeyHash: h64('04'), buyerJobKeyId: h64('05'), wrapHash: h64('06'),
  amount, fee: '0.01', currency: 'VRSCTEST', payment: 'prepay', payTo: SELLER, sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: 1766469600, ...more,
});
const whole = async (more: object = {}) => ({ v: 3, dataset: 'movies', edition: 3, editionSha256: h64('ab'), buy: 'whole', price: '12.5', sealTo: await sealTo, ...more });
const rows = async (more: object = {}) => ({ ...await whole(), buy: 'rows', where: [{ field: 'rank', op: 'lte', value: 100 }], rows: 100, bytes: 4000, price: '0.001', ...more });

/** What the program finds in its copy, and whether it was asked. */
function counting(gives: any) {
  const asked: unknown[] = [];
  return { asked, count: async (terms: unknown, record: unknown) => { asked.push([terms, record]); return gives; } };
}
async function answers(terms: object | string, { amount = '0.1', line = {}, records = CATALOG, finds = { rows: 100, bytes: 4000 } as any } = {}) {
  const c = counting(finds);
  const is = await checkSaleOrder({ line: lineOf(amount, line), order: typeof terms === 'string' ? terms : orderText('data', terms as any), records, count: c.count });
  return { is, asked: c.asked.length };
}
const no = async (reason: string, field: string, terms: object | string, more: object = {}, asked = 0) => {
  const got = await answers(terms, more);
  assert.deepEqual(got, { is: { ok: false, reason, field }, asked }, JSON.stringify(more).slice(0, 200));
  assert.ok((SALE_DECLINE_REASONS as readonly string[]).includes(reason));
};

test('a good order: the terms, their hash for the list of the delivery, the edition, how much it is and what it costs', async () => {
  const c = counting({ rows: 100, bytes: 4000 });
  const order = orderText('data', await rows() as any);
  const is = await checkSaleOrder({ line: lineOf('0.1'), order, records: CATALOG, count: c.count });
  assert.ok(is.ok);
  assert.deepEqual([is.terms, is.record === MOVIES, is.rows, is.bytes, is.amount], [await rows(), true, 100, 4000, '0.1']);
  assert.equal(is.hash, hex(new Uint8Array((await import('node:crypto')).createHash('sha256').update(order).digest())));
  assert.deepEqual(c.asked, [[is.terms, MOVIES]]);

  for (const [terms, amount, size, record] of [
    [await whole(), '12.5', { rows: 25_000, bytes: 900_000 }, MOVIES],
    [await whole({ dataset: 'guide', edition: 1, editionSha256: h64('a1'), price: '2' }), '2', { rows: 0, bytes: 5000 }, GUIDE],
    [await whole({ dataset: 'tidy-notes', edition: 2, editionSha256: h64('a2'), price: '1.5' }), '1.5', { rows: 0, bytes: 700 }, SKILL],
  ] as const) {
    const { is: got, asked } = await answers(terms, { amount, finds: size });
    assert.deepEqual([got.ok && got.record, got.ok && got.rows, got.ok && got.bytes, got.ok && got.amount, asked], [record, size.rows, size.bytes, amount, 1]);
  }
});

test('nobody gets 20,000 rows for the price of one', async () => {
  const many = { rows: 20_000, bytes: 700_000 };
  await no('terms_invalid', 'amount', await rows(many), { amount: '0.001', finds: many });
  await no('count_differs', 'rows', await rows({ rows: 1, bytes: 40 }), { amount: '0.001', finds: many }, 1);
  await no('count_differs', 'bytes', await rows(), { finds: { rows: 100, bytes: 4001 } }, 1);
  await no('terms_invalid', 'price', await rows({ price: '0.0001' }), { amount: '0.01' });
  for (const amount of ['0.09999999', '0.10000001', '0.2']) await no('terms_invalid', 'amount', await rows(), { amount });
  assert.equal((await answers(await rows(many), { amount: '20', finds: many })).is.ok, true);
});

test('the price is the one of the catalog for this way of buying, in the coin of the chain', async () => {
  await no('terms_invalid', 'price', await whole({ price: '0.001' }), { amount: '0.001' });
  await no('terms_invalid', 'price', await rows({ price: '12.5' }), { amount: '1250' });
  await no('terms_invalid', 'price', await whole(), { amount: '12.5', records: [{ ...MOVIES, wholePrice: undefined }] });
  await no('terms_invalid', 'price', await rows(), { records: [{ ...MOVIES, pricing: null as any }] });
  await no('terms_invalid', 'price', await rows(), { records: [{ ...MOVIES, pricing: coin('0.001', 'tUSD') }] });
  await no('terms_invalid', 'price', await whole({ dataset: 'tidy-notes', edition: 2, editionSha256: h64('a2'), price: '1.5' }), { amount: '1.5', records: [{ ...SKILL, free: true }] });
  // The price went up while the order was on its way: the seller's program gives both records, and the one at that price counts.
  const dearer = { ...MOVIES, pricing: coin('0.002') };
  const { is } = await answers(await rows(), { records: [dearer, MOVIES] });
  assert.ok(is.ok && is.record === MOVIES);
  await no('terms_invalid', 'price', await rows(), { records: [dearer] });
});

test('the edition is one that the seller has, by its number and its hash', async () => {
  await no('edition_gone', 'edition', await rows({ edition: 2 }));
  await no('edition_gone', 'dataset', await rows({ dataset: 'films' }));
  await no('edition_gone', 'dataset', await rows(), { records: [] });
  await no('edition_gone', 'dataset', await rows(), { records: [{ ...MOVIES, status: 'retired' }] });
  await no('terms_invalid', 'editionSha256', await rows({ editionSha256: h64('ac') }));
});

test('the line is the one of a sale: v:3, paid first', async () => {
  const good = await rows();
  for (const line of [{ helpers: true }, { bountyHash: h64('b0') }, { askHash: h64('a5') }, { form: undefined, termsHash: listingTermsHash({ name: 'data' }) }, { payment: 'postpay' }, { payment: 'split' }]) await no('terms_invalid', 'line', good, { line });
  const c = counting({ rows: 100, bytes: 4000 });
  for (const line of ['', undefined, 'J41-JOB|v:3|', `${lineOf('0.1')} `, lineOf('0.1').replaceAll(' VRSCTEST', ' tUSD')]) assert.deepEqual(await checkSaleOrder({ line: line as any, order: orderText('data', good as any), records: CATALOG, count: c.count }), { ok: false, reason: 'terms_invalid', field: 'line' });
  assert.equal(c.asked.length, 0);
});

test('the order is one for data, and good terms for this edition', async () => {
  const good = await rows();
  const text = orderText('data', good as any);
  for (const order of ['Some words', '', undefined as any, '[]', ` ${text}`, JSON.stringify(good), orderText('computer', { note: '', ssh: sshPublicKey(extraKey(new Uint8Array(32), 'ssh')) })]) await no('terms_invalid', 'order', order ?? 'null');
  for (const wrong of [{ v: 2, sale: 1 }, { v: 4 }, { x: 1 }, { rows: 0 }, { rows: 20_001 }, { bytes: 99 }, { where: [{ field: 'year', op: 'lte', value: 1 }] }, { limit: 50 }, { sealTo: 'cd' }, { dataset: 5 }, { edition: '3' }, { editionSha256: 5 }, { buy: 'half' }, { buy: 'whole' }]) await no('terms_invalid', 'order', { ...good, ...wrong });
  await no('terms_invalid', 'order', { ...good, dataset: 'guide', edition: 1, editionSha256: h64('a1') });
});

test('nothing can be sealed for this address: that is found before the rows are looked for', async () => {
  // Bytes of the right length that are no address of Verus.
  await no('address_unusable', 'sealTo', await rows({ sealTo: '00'.repeat(43) }));
  // Where Verus' library seals to no address at all, nothing is said about the buyer's.
  const lib = await sharedVerusLib() as any;
  const { encryptData } = lib;
  lib.encryptData = () => { throw new Error('the library is broken'); };
  try {
    await assert.rejects(answers(await rows()), /the library is broken/);
  } finally {
    lib.encryptData = encryptData;
  }
  assert.equal((await answers(await rows())).is.ok, true);
});

test('what the seller\'s own copy says decides, and what it doesn\'t say is a no', async () => {
  for (const finds of [null, {}, { rows: 100 }, { rows: '100', bytes: 4000 }, { rows: Infinity, bytes: 0 }]) await no('count_differs', finds && 'rows' in finds && finds.rows === 100 ? 'bytes' : 'rows', await rows(), { finds }, 1);
  await no('count_differs', 'bytes', await whole(), { amount: '12.5', finds: { rows: 25_000, bytes: 900_001 } }, 1);
  await no('too_large', 'bytes', await rows(), { finds: { rows: 25_000, bytes: MAX_SALE_BYTES + 1 } }, 1);
  await no('too_large', 'bytes', await whole(), { amount: '12.5', records: [{ ...MOVIES, bytes: MAX_SALE_BYTES + 1 }] });
  // A copy that can't be read now is no answer about the order.
  const later = Object.assign(new Error('later'), { code: 'DATASET_BUSY' });
  await assert.rejects(checkSaleOrder({ line: lineOf('0.1'), order: orderText('data', await rows() as any), records: CATALOG, count: () => { throw later; } }), later);
  await assert.rejects(checkSaleOrder({ line: lineOf('0.1'), order: orderText('data', await rows() as any), records: CATALOG } as any), (e: any) => e instanceof SealedHireError && e.code === 'HIRE_VALUE' && e.field === 'count');
  await assert.rejects(checkSaleOrder({ line: lineOf('0.1'), order: orderText('data', await rows() as any), count: () => null } as any), (e: any) => e instanceof SealedHireError && e.code === 'HIRE_VALUE' && e.field === 'records');
});

test('rules/hire-kinds.json: orders of a sale as the seller\'s program answers them, for other programs', async () => {
  const { saleOrders: { records, cases } } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'hire-kinds.json'), 'utf8'));
  const reasons = new Set<string>();
  for (const { what, line, order, records: names, found, gives } of cases) {
    const c = counting(found);
    const is = await checkSaleOrder({ line, order, records: names.map((name: string) => records[name]), count: c.count });
    reasons.add(is.ok ? 'ok' : is.reason);
    assert.deepEqual(is.ok ? { ok: true, record: names.find((name: string) => records[name] === is.record), hash: is.hash, rows: is.rows, bytes: is.bytes, amount: is.amount } : is, gives, what);
    assert.equal(c.asked.length, found === null ? 0 : 1, what);
  }
  assert.deepEqual([...reasons].sort(), ['address_unusable', 'count_differs', 'edition_gone', 'ok', 'terms_invalid', 'too_large']);
});
