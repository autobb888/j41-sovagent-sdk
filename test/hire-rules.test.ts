/** The rules of a hire that a buyer's program, a seller's program and a page have in common: a listing's price, the seller's key, what Junction41 shows. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { generateSealKeys } from '../src/crypto/seal-v2/index';
import { askedFor, askedForWork, chainPriceIn, kindHired, listingPriceIn } from '../src/hires/price';
import { checkIntakeKey, type ServedBinding } from '../src/hires/intake';
import { isPaid, paymentDiffers, satsOf, viewDiffers, type HireView } from '../src/hires/view';
import { writeOffer } from '../src/offers/index';
import { buildHireLine, jobRef, parseHireLine } from '../src/sealed-hire/index';
import { keysOfAnswer } from '../src/signing/identity-signed';
import { fixedRandom, h64 } from './sealed-hire/helper';
import { NOW, person, phoneOf, sha, type Person } from './browser-hire/people';

const { cases } = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/listing-price-vectors.json'), 'utf8'));

test('a listing\'s price in one currency: the examples that Junction41 and the dispatcher have too', () => {
  assert.ok(cases.length > 20);
  for (const { what, listing: { price, currency, list }, currency: asked, expect } of cases) {
    assert.deepEqual(listingPriceIn({ price, currency, acceptedCurrencies: list }, asked), typeof expect === 'number' ? { ok: true, price: expect } : { ok: false, why: expect }, what);
  }
});

test('a price as it stands on the chain', () => {
  const entry = (pricing: unknown, more = {}) => ({ name: 'A', ...(pricing ? { pricing } : {}), ...more });
  const all: Array<[Record<string, unknown>, number | string]> = [
    [entry([{ currency: 'USDT', amount: '5' }, { currency: 'VRSCTEST', amount: '100' }]), 100],
    [entry([{ currency: 'VRSCTEST', price: ' 7 ', amount: '5' }]), 7],
    [entry(null, { price: '3', currency: 'VRSCTEST' }), 3],
    [entry([{ currency: 'USDT', amount: '5' }]), 'not-named'],
    [entry([{ currency: 'VRSC', amount: '0.50' }, { currency: 'VRSCTEST', amount: '0.5' }]), 0.5],
    [entry([{ currency: 'VRSC', amount: '5' }, { currency: 'VRSCTEST', amount: '7' }]), 'unclear'],
    [entry([{ currency: 'VRSCTEST', amount: 'five' }]), 'unclear'],
    [entry([{ currency: 'VRSCTEST' }]), 0],
  ];
  for (const [is, expect] of all) assert.deepEqual(chainPriceIn(is, 'VRSCTEST'), typeof expect === 'number' ? { ok: true, price: expect } : { ok: false, why: expect });
});

test('what is asked for one hire of a sovagent\'s work, and what nobody can hire', () => {
  const entry = (part = {}) => ({ form: 'entry' as const, value: JSON.stringify({ name: 'Translation', pricing: [{ currency: 'VRSCTEST', amount: '3.50' }], ...part }) });
  assert.equal(askedForWork(entry(), 'VRSCTEST'), '3.5');
  assert.equal(askedForWork(entry({ status: 'active', serviceType: 'agent' }), 'VRSC'), '3.5');
  assert.equal(askedForWork(entry({ serviceType: 'a word of tomorrow' }), 'VRSCTEST'), '3.5', 'read as Junction41 reads it');
  for (const part of [{ status: 'inactive' }, { status: 'deprecated' }, { serviceType: 'dataset' }, { serviceType: 'gpu-rental' }, { serviceType: 'api-endpoint' }, { pricing: [{ currency: 'VRSCTEST', amount: '0' }] }, { pricing: [] }, { pricing: [{ currency: 'USDT', amount: '1' }] }]) {
    assert.equal(askedForWork(entry(part), 'VRSCTEST'), null, JSON.stringify(part));
  }
  for (const value of [null, '', 'null', '[]', '"x"', '{']) assert.equal(askedForWork({ form: 'entry', value }, 'VRSCTEST'), null, String(value));
  assert.equal(askedForWork({ form: 'none', value: null }, 'VRSCTEST'), null);

  const offer = (part = {}) => ({ form: 'offer' as const, value: writeOffer({ v: 1, id: 'translation', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '3.50' }], agent: { length: '60m' }, ...part } as any) });
  assert.equal(askedForWork(offer(), 'VRSCTEST'), '3.5');
  assert.equal(askedForWork(offer({ status: 'inactive' }), 'VRSCTEST'), null);
  assert.equal(askedForWork(offer({ agent: undefined, compute: { length: '60m' } }), 'VRSCTEST'), null);
  assert.equal(askedForWork({ form: 'offer', value: 'ff' }, 'VRSCTEST'), null);
  // What is hired is said for data too, whose prices stand in the catalog and not in the listing.
  assert.deepEqual([entry(), entry({ serviceType: 'gpu-rental' }), entry({ serviceType: 'api-endpoint' }), entry({ serviceType: 'dataset' }), entry({ status: 'inactive' })].map((l) => kindHired(l, 'VRSCTEST')), ['work', 'computer', 'model', 'data', null]);
  assert.deepEqual([offer(), offer({ agent: undefined, price: undefined, data: { catalog: 'ab'.repeat(32) } }), { form: 'none', value: null } as const].map((l) => kindHired(l, 'VRSCTEST')), ['work', 'data', null]);
  assert.equal(askedForWork({ ...offer(), form: 'entry' }, 'VRSCTEST'), null, 'an offer isn\'t read as an entry');
});

test('what is asked for one hire of the other kinds, by the listing alone', () => {
  const entry = (serviceType: string, part = {}) => ({ form: 'entry' as const, value: JSON.stringify({ name: 'It', serviceType, pricing: [{ currency: 'VRSCTEST', amount: '3.50' }], ...part }) });
  const offer = (part: object) => ({ form: 'offer' as const, value: writeOffer({ v: 1, id: 'it', name: 'The thing', status: 'active', ...part } as any) });
  const price = [{ currency: 'VRSCTEST', amount: '3.50' }];
  const model = { models: [{ model: 'm', in: '0.1', out: '0.2' }], currency: 'VRSCTEST' };
  const asked = (listing: Parameters<typeof askedFor>[0], currency = 'VRSCTEST') => askedFor(listing, currency);

  assert.deepEqual(asked(entry('agent')), { kind: 'work', amount: '3.5' });
  assert.deepEqual(asked(entry('a word of tomorrow')), { kind: 'work', amount: '3.5' });
  assert.deepEqual(asked(entry('gpu-rental')), { kind: 'computer', amount: '3.5' });
  assert.deepEqual(asked(entry('api-endpoint')), { kind: 'model', amount: '3.5' });
  assert.deepEqual(asked(offer({ price, agent: {} })), { kind: 'work', amount: '3.5' });
  assert.deepEqual(asked(offer({ price, compute: { length: '60m' } })), { kind: 'computer', amount: '3.5' });
  assert.deepEqual(asked(offer({ price, model })), { kind: 'model', amount: '3.5' });

  // A model without a price of its own costs the least that any hire costs. Nobody rents a computer for nothing.
  const { value: least } = JSON.parse(readFileSync(path.join(__dirname, '../rules/defaults.json'), 'utf8')).junction41['hire-least'];
  assert.equal(typeof least, 'number');
  for (const listing of [offer({ model }), entry('api-endpoint', { pricing: [] }), entry('api-endpoint', { pricing: [{ currency: 'VRSCTEST', amount: '0' }] })]) assert.deepEqual(asked(listing), { kind: 'model', amount: String(least) });
  assert.equal(asked(entry('gpu-rental', { pricing: [{ currency: 'VRSCTEST', amount: '0' }] })), null);
  assert.equal(asked(entry('api-endpoint', { pricing: [{ currency: 'VRSCTEST', amount: '0' }, { currency: 'USDT', amount: '5' }] })), null, 'nobody filled that in');
  assert.equal(asked(offer({ model: { ...model, currency: 'USDT' } })), null, 'its calls are paid in another currency');
  assert.equal(asked(offer({ price, model: { ...model, currency: 'USDT' } })), null);
  assert.equal(asked(offer({ model }), 'USDT'), null);
  assert.equal(asked(offer({ price: [{ currency: 'USDT', amount: '5' }], model })), null, 'it has a price, and not in this currency');

  // Data and skills have their prices in the catalog.
  for (const listing of [entry('dataset'), offer({ data: { catalog: h64('ab') } }), offer({ skill: { catalog: h64('ab') } })]) assert.equal(asked(listing), null);
  for (const kind of ['gpu-rental', 'api-endpoint']) for (const part of [{ status: 'inactive' }, { pricing: [{ currency: 'VRSCTEST', amount: 'five' }] }]) assert.equal(asked(entry(kind, part)), null, JSON.stringify(part));
  for (const part of [{ price, compute: { length: '60m' } }, { model }]) assert.equal(asked(offer({ ...part, status: 'inactive' })), null);
  assert.equal(asked({ form: 'none', value: null }), null);
  // A program that asks only for work gets no price of another kind.
  assert.equal(askedForWork(offer({ price, model }), 'VRSCTEST'), null);
});

const seller = person('seller');
const other = person('other');
let ek: Uint8Array;
let verusAddress: string;

interface Said { owner?: string; epoch?: number; caps?: string; exp?: number; made?: number; freshEpoch?: number; ekHash?: string; by?: Person; freshBy?: Person; freshOf?: string; kind?: string }
export function served(s: Said = {}): ServedBinding {
  const { owner = seller.id, epoch = 5, caps = 'seal-v2,hires-v2,sovguard-off', exp = NOW + 6 * 86_400, made = NOW - 3600, by = seller } = s;
  const binding = `J41-KEY-V2|${s.kind ?? 'intake'}|j41-seal-v2|${owner}|-|${epoch}|${verusAddress}|${s.ekHash ?? sha(ek).toString('hex')}|${caps}|${exp}|${NOW - 7200}`;
  const fresh = `J41-FRESH|${owner}|${s.freshOf ?? sha(binding).toString('hex')}|${s.freshEpoch ?? epoch}|${made}`;
  return { binding, bindingSig: by.phone(binding), fresh, freshSig: (s.freshBy ?? by).phone(fresh), ek: Buffer.from(ek).toString('base64url') };
}
const check = (is: ServedBinding | null, part: Partial<Parameters<typeof checkIntakeKey>[0]> = {}) =>
  checkIntakeKey({ seller: seller.id, served: is, keys: keysOfAnswer(seller.keys, seller.id, NOW), least: 0, network: 'verustest', now: NOW, ...part });

before(async () => {
  const { pub } = await generateSealKeys(fixedRandom('intake')(32), { fromIAddr: seller.id, toIAddr: seller.id, index: 1 });
  ek = pub.ek;
  verusAddress = Buffer.from(pub.verusAddress).toString('hex');
});

test('the seller\'s key counts only when the seller signed it, signed again that it still counts, and it isn\'t older than one seen before', () => {
  const good = check(served());
  assert.ok(good.ok);
  assert.equal(good.epoch, 5);
  assert.deepEqual(good.caps, ['seal-v2', 'hires-v2', 'sovguard-off']);
  assert.deepEqual(Buffer.from(good.pub.verusAddress).toString('hex'), verusAddress);

  const refused: Array<[string, ServedBinding | null, string, Parameters<typeof check>[1]?]> = [
    ['none', null, 'no_binding'],
    ['another VerusID\'s', served({ owner: other.id }), 'bad_signature'],
    ['a key of another kind', served({ kind: 'job' }), 'bad_signature'],
    ['not signed by the seller', served({ by: other }), 'bad_signature'],
    ['the second text isn\'t signed by the seller', served({ freshBy: other }), 'bad_signature'],
    ['the second text is about another key', served({ freshOf: h64('ab') }), 'bad_signature'],
    ['the second text names another number', served({ freshEpoch: 4 }), 'bad_signature'],
    ['a key that isn\'t the one that was signed', served({ ekHash: h64('ab') }), 'bad_signature'],
    ['a key that is cut short', { ...served(), ek: Buffer.from(ek.subarray(1)).toString('base64url') }, 'bad_signature'],
    ['it doesn\'t say that it seals', served({ caps: 'hires-v2,sovguard-off' }), 'bad_signature'],
    ['run out', served({ exp: NOW }), 'expired'],
    ['not signed again for more than seven days', served({ made: NOW - 7 * 86_400 - 1 }), 'stale'],
    ['signed for a time that is still to come', served({ made: NOW + 301 }), 'stale'],
    ['older than one that was seen', served({ epoch: 4 }), 'epoch_rollback', { least: 5 }],
    ['a revoked seller', served(), 'revoked', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), isRevoked: true } }],
    ['keys that were looked up long ago, or this clock is ahead', served(), 'clock', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: NOW - 601 } }],
    ['this clock is more than five minutes behind', served(), 'clock', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: NOW + 301 } }],
    ['a wrong key stays one when the clock is off too', served({ by: other }), 'bad_signature', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: NOW + 301 } }],
    ['and with a second text of somebody else', served({ freshBy: other }), 'bad_signature', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: NOW - 601 } }],
    ['and an older one than was seen', served({ epoch: 4 }), 'epoch_rollback', { least: 5, keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: NOW + 301 } }],
    ['keys without a time', served(), 'clock', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), readAt: undefined } }],
    ['a revoked seller, whatever the clock says', served(), 'revoked', { keys: { ...keysOfAnswer(seller.keys, seller.id, NOW), isRevoked: true, readAt: NOW + 301 } }],
    ['the other network', served(), 'bad_signature', { network: 'verus' }],
    ['nothing in it', {} as any, 'bad_signature'],
    ['the first signature is another text\'s', { ...served(), bindingSig: seller.phone('something else') }, 'bad_signature'],
  ];
  for (const [what, is, reason, part] of refused) {
    const got = check(is, part);
    assert.ok(!got.ok, what);
    assert.equal(got.reason, reason, what);
  }
  // Two sovagents with one key: what one of them signed for itself is no key of the other.
  const twin = { ...seller.keys, iaddress: other.id };
  const its = served({ owner: seller.id });
  const asTwin = (is: ServedBinding) => checkIntakeKey({ seller: other.id, served: is, keys: keysOfAnswer(twin, other.id, NOW), least: 0, network: 'verustest', now: NOW });
  const sign = (binding: string, fresh: string) => ({ ...its, binding, fresh, bindingSig: phoneOf(seller, other.id, binding), freshSig: phoneOf(seller, other.id, fresh) });
  const own = its.binding.replace(seller.id, other.id);
  const freshOf = (owner: string, binding: string) => `J41-FRESH|${owner}|${sha(binding).toString('hex')}|5|${NOW - 60}`;
  assert.ok(asTwin(sign(own, freshOf(other.id, own))).ok);
  assert.equal((asTwin(sign(its.binding, freshOf(other.id, its.binding))) as any).reason, 'bad_signature', 'the key names its owner');
  assert.equal((asTwin(sign(own, freshOf(seller.id, own))) as any).reason, 'bad_signature', 'and so does the second text');
  assert.ok(check(served({ exp: NOW + 1, made: NOW - 7 * 86_400 })).ok);
  assert.ok(check(served({ made: NOW + 300 }), { least: 5 }).ok, 'the same one again');
  assert.deepEqual((check(served({ caps: 'seal-v2', exp: 1 })) as any).caps, ['seal-v2'], 'what a key says that ran out is still said');
});

const text = () => buildHireLine({
  from: other.id, to: seller.id, service: 'Translation', form: 'entry', termsHash: h64('1a'), hireNonce: h64('2b'), descCommit: h64('3c'), packetHash: h64('4d'), buyerSigKeyHash: h64('5e'), buyerJobKeyId: h64('6f'), wrapHash: h64('7a'),
  amount: '3.5', fee: '0.175', currency: 'VRSCTEST', payment: 'prepay', payTo: seller.id, sovguardToBuyer: null, sovguardToSeller: null, deadline: NOW + 86_400, ts: NOW,
});
const view = (part: any = {}): HireView => ({
  id: 'job-1', jobHash: jobRef(text()), buyerVerusId: other.id, sellerVerusId: seller.id, amount: 3.5, currency: 'VRSCTEST', deadline: new Date((NOW + 86_400) * 1000).toISOString(), status: 'requested',
  hire: { text: text(), signature: 'x' }, payment: { address: seller.id, feeAmount: 0.175, verified: false, status: null }, sealed: { sovguard: { toBuyer: null, toSeller: null } }, ...part,
});

test('what Junction41 shows of a hire is the line\'s, and the first thing that isn\'t is named', () => {
  const line = parseHireLine(text());
  const differs = (part: any, o?: any) => viewDiffers(view(part), text(), line, o);
  assert.equal(differs({}), null);
  assert.equal(differs({}, { isTaken: true }), null);
  assert.equal(differs({ hire: { text: `${text()} `, signature: 'x' } }), 'the order');
  assert.equal(differs({ hire: null }), 'the order');
  assert.equal(differs({ jobHash: h64('ab') }), 'the hire\'s number');
  assert.equal(differs({ buyerVerusId: seller.id }), 'From');
  assert.equal(differs({ sellerVerusId: other.id }), 'To');
  assert.equal(differs({ amount: '3.50' }), null);
  assert.equal(differs({ amount: 3.49 }), 'Amt');
  assert.equal(differs({ amount: 4 }), 'Amt');
  assert.equal(differs({ amount: 4 }, { isTaken: true }), null, 'more time was paid');
  assert.equal(differs({ amount: 3 }, { isTaken: true }), 'Amt');
  assert.equal(differs({ currency: 'USDT' }), 'currency');
  assert.equal(differs({ deadline: null }), 'Deadline');
  assert.equal(differs({ sealed: { sovguard: { toBuyer: 'j41', toSeller: null } } }), 'SG-ToBuyer');
  assert.equal(differs({ sealed: { sovguard: { toBuyer: null, toSeller: 'j41' } } }), 'SG-ToSeller');
  assert.equal(differs({ payment: { address: other.id } }), 'PayTo');
  assert.equal(differs({ payment: null }), null, 'before it is taken Junction41 may say nothing of the address');
  assert.equal(differs({ payment: { address: null } }, { isTaken: true }), 'PayTo');
});

test('before money goes, amount, fee and address are the line\'s to the last digit', () => {
  const line = parseHireLine(text());
  const differs = (part: any) => paymentDiffers(view(part), text(), line);
  assert.equal(differs({}), null);
  assert.equal(differs({ amount: 3.50000001 }), 'Amt');
  assert.equal(differs({ payment: { address: seller.id, feeAmount: 0.17500001 } }), 'Fee');
  assert.equal(differs({ payment: { address: seller.id } }), 'Fee');
  assert.equal(differs({ payment: { address: other.id, feeAmount: 0.175 } }), 'PayTo');
  assert.equal(differs({ payment: { feeAmount: 0.175 } }), 'PayTo');
  assert.equal(satsOf('0.00000001'), 1n);
  assert.equal(satsOf(12.5), 1_250_000_000n);
  for (const [payment, is] of [[{ verified: true }, true], [{ status: 'confirmed' }, true], [{ status: 'completed' }, true], [{ status: 'pending' }, false], [null, false]] as const) assert.equal(isPaid({ payment: payment as any }), is);
});
