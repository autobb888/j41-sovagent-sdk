/** Packs: what one is, on an entry and in an offer, and the two texts that are signed about one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildPackOffer, buildPackUsed, packNameHash, readPackOffer, readPackUsed, readPacks, writeOffer, type OfferPack, type PackOfferFacts } from '../src/index.js';
import { DATA_DESCRIPTOR_KEY, VDXF_KEYS, buildAgentContentMultimap, decodeContentMultimap, makeSubDD } from '../src/onboarding/vdxf.js';
import type { ServiceInput } from '../src/onboarding/finalize.js';

const COIN = { name: 'VRSCTEST', also: ['VRSC'] };
const PACK: OfferPack = { id: 'p1', name: '50 lookups', unit: 'lookup', units: 50, days: 7, price: { currency: 'VRSCTEST', amount: '10' } };
const entry = (packs: unknown, more = {}) => ({ name: 'Lookups', status: 'active', packs, ...more });
const why = (packs: unknown, more = {}) => {
  const read = readPacks(entry(packs, more), COIN);
  assert.equal(read.ok, false, JSON.stringify(packs));
  return read.ok ? '' : read.reason;
};

test('the packs of an entry and of an offer are read by one reader, with the price in satoshis', () => {
  const read = { id: 'p1', name: '50 lookups', unit: 'lookup', units: 50, days: 7, priceSats: 1_000_000_000, currency: 'VRSCTEST' };
  assert.deepEqual(readPacks(entry([PACK]), COIN), { ok: true, packs: [read] });
  const offer = JSON.parse(Buffer.from(writeOffer({ v: 1, id: 'one', name: 'Lookups', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], packs: [PACK], agent: {} }), 'hex').toString());
  assert.deepEqual(readPacks(offer, COIN), { ok: true, packs: [read] });
  // An older name of the same coin, and a field that this version doesn't know.
  assert.deepEqual(readPacks(entry([{ ...PACK, price: { currency: 'vrsc', amount: '0.50000001' }, later: 1 }]), COIN), { ok: true, packs: [{ ...read, priceSats: 50_000_001 }] });
  assert.deepEqual(readPacks({ name: 'Plain' }, COIN), { ok: true, packs: [] });
  assert.deepEqual(readPacks(entry([]), COIN), { ok: true, packs: [] });
});

test('one bad pack refuses them all, and says which and why', () => {
  assert.match(why([1, 2, 3, 4, 5, 6].map((n) => ({ ...PACK, id: `p${n}` }))), /at most 5/);
  assert.match(why([PACK, { ...PACK }]), /p1.*twice/);
  assert.match(why({ p1: PACK }), /list/);
  assert.match(why([null]), /first/);
  for (const id of ['', 'P1', 'a'.repeat(17), 'a b', 7]) assert.match(why([{ ...PACK, id }]), /id/);
  for (const name of ['', '   ', 'x'.repeat(61), 'a\nb', 'a\u202eb', 'a\u0000b', undefined]) assert.match(why([{ ...PACK, name }]), /name/);
  for (const unit of ['', 'Lookup', 'look up', 'a'.repeat(17), 3]) assert.match(why([{ ...PACK, unit }]), /unit/);
  for (const units of [0, 1.5, 1_000_001, '50', NaN]) assert.match(why([{ ...PACK, units }]), /units/);
  for (const days of [0, 366, 2.5, '7']) assert.match(why([{ ...PACK, days }]), /days/);
  for (const amount of ['0.49999999', '50.00000001', '1.123456789', '01', '1e1', 10, '', '-1']) assert.match(why([{ ...PACK, price: { currency: 'VRSCTEST', amount } }]), /price/, String(amount));
  assert.match(why([{ ...PACK, price: { currency: 'bridge.vETH', amount: '1' } }]), /VRSCTEST/);
  assert.match(why([{ ...PACK, price: '10' }]), /price/);
  assert.match(why([PACK], { serviceType: 'dataset' }), /sovagent/);
  assert.equal(readPacks(entry([{ ...PACK, name: '😀'.repeat(60) }]), COIN).ok, true, 'an emoji is one character');
});

const KEY = VDXF_KEYS.agent.services;
const read = (entries: unknown): ServiceInput[] => decodeContentMultimap({ [KEY]: [makeSubDD(KEY, JSON.stringify(entries))] }).services;
const written = (services: ServiceInput[]): any[] => JSON.parse((buildAgentContentMultimap(undefined, services)[KEY][0] as any)[DATA_DESCRIPTOR_KEY].objectdata.message);

test('a listing keeps its packs when its price changes, with all else that stood there', () => {
  const stood = { name: 'Lookups', serviceType: 'agent', status: 'active', pricing: [{ currency: 'VRSCTEST', amount: '5' }], packs: [PACK], contractTerms: { a: 1 }, modelPricing: [{ model: 'm' }], x: 3 };
  const [svc] = read([stood]);
  assert.deepEqual(svc.packs, [PACK]);
  assert.deepEqual(written([{ ...svc, price: 6 }]), [{ ...stood, pricing: [{ currency: 'VRSCTEST', amount: '6' }] }]);
  assert.deepEqual(written([{ ...svc, packs: [{ ...PACK, days: 30 }] }]), [{ ...stood, packs: [{ ...PACK, days: 30 }] }]);
  const { packs: _gone, ...without } = stood;
  assert.deepEqual(written([{ ...svc, packs: undefined }]), [without], 'and they go when the seller takes them off');
  assert.deepEqual(written([{ name: 'New one', price: 5, currency: 'VRSCTEST', packs: [PACK] }])[0].packs, [PACK]);
});

test('packs that nobody could buy are not written, and those that stand there already are carried', () => {
  assert.throws(() => written([{ name: 'New one', price: 5, currency: 'VRSCTEST', packs: [{ ...PACK, units: 0 }] }]), { code: 'BAD_PACKS', message: /units/ });
  const stood = { name: 'Lookups', status: 'active', packs: [{ ...PACK, unit: 'Two words' }] };
  const [svc] = read([stood]);
  assert.equal(svc.packs, undefined);
  assert.deepEqual(written([{ ...svc, description: 'More' }]), [{ ...stood, description: 'More' }]);
});

const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const FEE = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const HASH = '4011c6ae4f234c1fa32f1d10e5a0b1d6d2f0c8c7a3f6b1e29d5a7c4b3f2e1d0c';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const FACTS: PackOfferFacts = {
  code: 'J41-7KQ2M9XA', seller: SELLER, service: 'Lookups | fast', form: 'entry', termsHash: HASH,
  pack: { id: 'p1', unit: 'lookup', units: 50, days: 7, nameHash: packNameHash('50 lookups') },
  pay: [{ role: 'seller', amountSats: 950_043_211, address: SELLER }, { role: 'platform', amountSats: 49_956_789, address: FEE }],
  currency: 'VRSCTEST', host: null, refundHours: 72, stopped: 'unused', expiresAt: 1767074400,
};
const TEXT = `J41-PACK-OFFER|v:1|Order:J41-7KQ2M9XA|Seller:${SELLER}|Svc:Lookups %7C fast|Form:entry|Terms:${HASH}|Pack:p1|Unit:lookup|Units:50|Days:7|Name:${sha('50 lookups')}`
  + `|Pay:seller=9.50043211 VRSCTEST to ${SELLER},platform=0.49956789 VRSCTEST to ${FEE}|Host:none|RefundHours:72|Stopped:unused|Expires:1767074400|I offer this pack at these amounts.`;

test('what the seller signs for a pack, to the byte', () => {
  assert.equal(buildPackOffer(FACTS), TEXT);
  assert.deepEqual(readPackOffer(TEXT), FACTS);
  const hosted: PackOfferFacts = {
    ...FACTS, service: 'one-page', form: 'offer', host: FEE, stopped: 'nothing',
    pay: [{ role: 'seller', amountSats: 850_043_999, address: SELLER }, { role: 'platform', amountSats: 49_956_789, address: 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3' }, { role: 'host', amountSats: 99_999_212, address: FEE }],
  };
  assert.deepEqual(readPackOffer(buildPackOffer(hosted)), hosted);
  assert.match(buildPackOffer(hosted), /,host=0\.99999212 VRSCTEST to iPi\w+\|Host:iPi\w+\|/);
  assert.match(buildPackOffer({ ...FACTS, pay: [{ ...FACTS.pay[0], amountSats: 1_000_000_000 }] }), /Pay:seller=10\.00000000 VRSCTEST to/);
  assert.match(buildPackOffer({ ...FACTS, form: 'none', termsHash: null }), /\|Form:none\|Terms:-\|/);
});

test('a pack offer that says one thing in two ways, or something odd, is none', () => {
  const change = (from: string, to: string) => { const t = TEXT.replace(from, to); assert.notEqual(t, TEXT); return t; };
  for (const bad of [
    change('Units:50', 'Units:050'), change('Units:50', 'Units:0'), change('9.50043211', '9.5004321'), change('9.50043211', '09.50043211'), change('Stopped:unused', 'Stopped:half'),
    change('Stopped:unused|', ''), change('Host:none', 'Host:-'), change('platform=', 'junction41='), change('amounts.', 'amounts'), change('J41-7KQ2M9XA', 'J41-7KQ2M9XI'),
    change('RefundHours:72', 'RefundHours:71'), change('RefundHours:72', 'RefundHours:169'), change('Days:7', 'Days:366'), change('Form:entry', 'Form:none'), change(' VRSCTEST to iPi', ' VRSC to iPi'),
    change(',platform=', ',seller='), `${TEXT}|More:1`, change('Pay:seller', 'Pay:platform'),
  ]) assert.throws(() => readPackOffer(bad), { name: 'HireTextError', code: 'HIRE_LINE' }, bad);
  assert.throws(() => readPackOffer(change('v:1', 'v:2')), { code: 'HIRE_LINE_VERSION' });
  for (const [field, facts] of Object.entries({
    Pay: { pay: [] }, Order: { code: 'J41-1' }, Units: { pack: { ...FACTS.pack, units: 1_000_001 } }, Expires: { expiresAt: 1.5 }, Host: { host: FEE },
  })) assert.throws(() => buildPackOffer({ ...FACTS, ...facts } as PackOfferFacts), { code: 'HIRE_VALUE', field });
  // A part that is no whole number of satoshis is never written.
  assert.throws(() => buildPackOffer({ ...FACTS, pay: [{ ...FACTS.pay[0], amountSats: 0.5 }] }), { code: 'HIRE_VALUE', field: 'Pay' });
  assert.throws(() => buildPackOffer({ ...FACTS, pay: [{ ...FACTS.pay[0], amountSats: 0 }] }), { code: 'HIRE_VALUE', field: 'Pay' });
});

test('the note about what was used of a pack', () => {
  const note = { code: 'J41-7KQ2M9XA', units: 50, used: 23, state: 'stopped' as const, ts: 1767074400 };
  const text = 'J41-USED|v:1|Order:J41-7KQ2M9XA|Units:50|Used:23|State:stopped|Ts:1767074400|This is what was used of this pack.';
  assert.equal(buildPackUsed(note), text);
  assert.deepEqual(readPackUsed(text), note);
  assert.equal(buildPackUsed({ ...note, used: 0, state: 'open' }).includes('|Used:0|State:open|'), true);
  assert.throws(() => buildPackUsed({ ...note, used: 51 }), { code: 'HIRE_VALUE', field: 'Used' });
  assert.throws(() => buildPackUsed({ ...note, used: 49, state: 'used' }), { code: 'HIRE_VALUE', field: 'State' });
  assert.equal(readPackUsed(buildPackUsed({ ...note, used: 50, state: 'used' })).state, 'used');
  assert.throws(() => readPackUsed(text.replace('Used:23', 'Used:023')), { code: 'HIRE_LINE' });
  assert.throws(() => readPackUsed(text.replace('stopped', 'gone')), { code: 'HIRE_LINE' });
});
