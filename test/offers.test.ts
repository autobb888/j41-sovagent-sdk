/** The form of an offer, by the examples in rules/odd/offers/, which other programs are tested with as well. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';
import {
  OFFER_KINDS, OFFER_MAX_BYTES, OfferError, TERMS_FORMS, addUp, helperLimits, helpersLine, lengthWords, newWord, offerHash, offerMinutes, offerSays, priceNow, readOffer, readSince, sinceNow, termsLines, termsOf, writeOffer,
  type Offer, type TermsDefaults,
} from '../src/offers/index.js';

const ROOT = path.join(__dirname, '..');
const ODD = path.join(ROOT, 'rules', 'odd', 'offers');
const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');
const text = (value: string) => Buffer.from(value, 'hex').toString('utf8');
const odd = fs.readdirSync(ODD).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, name), 'utf8')) }));
const COIN = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'defaults.json'), 'utf8')).currencies[0];
const PAGE: Offer = { v: 1, id: 'page', name: 'A page', status: 'active', price: [{ currency: 'VRSCTEST', amount: '0.5' }], agent: { length: '240m' } };
const DATA: Offer = { v: 1, id: 'weather', name: 'Weather', status: 'active', data: { catalog: 'ab'.repeat(32) } };
const FULL: Offer = {
  v: 1, id: 'page-1', name: 'Eine Seite für dich 🌍', text: 'One page.\nWith two lines.', category: 'writing', status: 'active',
  price: [{ currency: 'VRSCTEST', amount: '0.5' }, { currency: 'bridge.vETH', amount: '12.50' }], sovguard: 'none',
  terms: { refundPercent: 50, refundHours: 96, complainHours: 48, rework: 1, away: 'time', stopped: 'unused' },
  packs: [{ id: 'fifty', name: '50 questions', unit: 'question', units: 50, days: 30, price: { currency: 'VRSCTEST', amount: '5' } }],
  hosting: { open: true, cut: 20, approval: 'auto' }, contract: { pass: true },
  agent: { length: '90m', type: 'autonomous', models: ['m-1'], can: ['write'], speaks: ['en'], extensionPercent: 5 },
};
/** The same without the words that are read and never written. */
const { hosting: _hosting, contract: _contract, ...WRITABLE } = { ...FULL, terms: { ...FULL.terms, away: 'nothing' as const } };

for (const one of odd.filter((o) => o.read)) {
  test(`rules/odd/offers/${one.name}: ${one.what}`, () => {
    const read = readOffer(hex(one.text));
    assert.deepEqual(read.ok ? { ok: true, unknown: read.unknown } : { refused: read.refused, field: read.field }, one.read);
    if (read.ok) assert.deepEqual(read.offer, JSON.parse(one.text));
    if (one.hire) assert.deepEqual(read.ok && priceNow(read.offer, COIN), one.hire);
    if (one.says) assert.deepEqual(read.ok && offerSays(read.offer), one.says);
    if (one.helpers !== undefined) assert.deepEqual(read.ok && helperLimits(read.offer), one.helpers);
  });
}

for (const one of odd.filter((o) => o.counts)) {
  test(`rules/odd/offers/${one.name}: ${one.what}`, () => {
    const now = addUp(one.values.map((v: any) => ({ value: hex(v.text), height: v.height })), one.since);
    assert.equal(now.unreadable.length, one.unreadable);
    assert.deepEqual(now.offers.map((o) => (o.offer
      ? { id: o.id, name: o.offer.name, ...(o.offer.status === 'active' ? {} : { status: o.offer.status }) } : { id: o.id, closed: o.field })), one.counts);
  });
}

test('there is an example for each thing that a seller can get wrong, and no other file in the folder', () => {
  assert.ok(odd.length >= 79);
  assert.deepEqual([...new Set(odd.filter((o) => o.name.startsWith('right-')).map((o) => OFFER_KINDS.find((kind) => kind in JSON.parse(o.text))))].sort(), ['agent', 'compute', 'data', 'model', 'skill']);
  assert.deepEqual(odd.filter((o) => !!o.read === !!o.counts), []);
});

test('writeOffer writes the fields in their order, unknown ones last and as they came, and reads back the same', () => {
  const mixed = Object.fromEntries(Object.entries({ later: { b: 1, a: [2, null] }, ...WRITABLE, terms: { why: 'x', ...WRITABLE.terms, rework: 0 } }).reverse());
  const written = writeOffer(mixed as unknown as Offer);
  assert.match(text(written), /^\{"v":1,"id":"page-1","name":"Eine Seite für dich 🌍","text":"One page\.\\nWith two lines\.","category":"writing","status":"active","price":\[\{"currency"/);
  assert.match(text(written), /"terms":\{"refundPercent":50,"refundHours":96,"complainHours":48,"rework":0,"away":"nothing","stopped":"unused","why":"x"\}/);
  assert.match(text(written), /,"later":\{"b":1,"a":\[2,null\]\}\}$/);
  const read = readOffer(written);
  assert.ok(read.ok);
  assert.deepEqual(read.offer, mixed);
  assert.deepEqual(read.unknown, ['terms.why', 'later']);
  assert.equal(writeOffer(read.offer), written);
  assert.equal(writeOffer({ ...PAGE, text: undefined }), writeOffer(PAGE), 'a field without a value is left out');
});

test('writeOffer writes nothing that a reader would refuse, and names the field', () => {
  const refused = (offer: unknown, field: string) => assert.throws(() => writeOffer(offer as Offer), (e: unknown) => e instanceof OfferError && e.code === 'OFFER_REFUSED' && e.field === field, field);
  refused({ ...PAGE, terms: { away: 'money' } }, 'terms.away');
  refused({ ...PAGE, price: [{ currency: 'VRSCTEST', amount: 0.5 }] }, 'price[0].amount');
  refused({ ...PAGE, agent: undefined }, 'kind');
  // A rented computer can be complained about as long as the time runs, whatever else is written.
  refused({ v: 1, id: 'gpu', name: 'A computer', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], compute: { length: '60m' }, terms: { complainHours: 48 } }, 'terms.complainHours');
  refused({ ...PAGE, data: { catalog: 'ab'.repeat(32) } }, 'data');
  refused(null, 'form');
  const fits = { ...PAGE, notes: '' };
  const left = OFFER_MAX_BYTES - writeOffer(fits as Offer).length / 2;
  assert.equal(writeOffer({ ...fits, notes: 'x'.repeat(left) } as Offer).length / 2, OFFER_MAX_BYTES);
  refused({ ...fits, notes: 'x'.repeat(left + 1) }, 'size');
});

test('the hash is over the bytes as they stand, and nothing else has one', () => {
  const said = '{"v":1}';
  assert.equal(offerHash(hex(said)), createHash('sha256').update(said).digest('hex'));
  assert.equal(offerHash(hex(said).toUpperCase()), offerHash(hex(said)));
  for (const wrong of ['', 'abc', 'zz', undefined]) assert.throws(() => offerHash(wrong as string), { code: 'NOT_HEX' });
});

test('one that writes a name of every object is not taken for the field', () => {
  const read = readOffer(hex('{"v":1,"id":"page","name":"A page","status":"active","price":[{"currency":"VRSCTEST","amount":"0"}],"agent":{},"__proto__":{"status":"retired"},"constructor":1}'));
  assert.ok(read.ok);
  assert.deepEqual(read.unknown, ['__proto__', 'constructor']);
  assert.equal(read.offer.status, 'active');
  assert.match(text(writeOffer(read.offer)), /"__proto__":\{"status":"retired"\},"constructor":1\}$/);
});

test('the length of a hire', () => {
  assert.equal(offerMinutes(FULL), 90);
  assert.equal(offerMinutes(DATA), null);
  const read = (kind: 'agent' | 'compute', length: unknown) => {
    const one = readOffer(hex(JSON.stringify({ v: 1, id: 'one', name: 'One of them', status: 'active', price: PAGE.price, [kind]: { length } })));
    return one.ok ? offerMinutes(one.offer) : one.field;
  };
  for (const [kind, least] of [['agent', 60], ['compute', 1]] as const) {
    for (const minutes of [least, 100, 10080]) assert.equal(read(kind, `${minutes}m`), minutes, `${kind} ${minutes}m`);
    for (const wrong of [`${least - 1}m`, '10081m', '060m', '90', '90M', '1.5h', '4h', '2d', ' 90m', '90m ', '-90m', '9e1m', '', 90, null]) assert.equal(read(kind, wrong), `${kind}.length`, `${kind} ${wrong}`);
  }
  assert.deepEqual([1, 45, 60, 90, 100, 240, 1440, 10080].map(lengthWords), ['1 minute', '45 minutes', '1 hour', '1.5 hours', '1 hour 40 minutes', '4 hours', '24 hours', '7 days']);
});

test('listing.since is a block number and nothing else', () => {
  assert.equal(readSince(hex('1234567')), 1234567);
  for (const wrong of ['0', '-1', '1.5', '"12"', '1e3', '0012', 'null', '']) assert.equal(readSince(hex(wrong)), null, wrong);
  assert.equal(readSince(undefined), null);
  const v = (text: string, height?: number | null) => ({ value: hex(text), height });
  // A block number is short. What is longer isn't even opened: lists in lists by the thousand would end the program.
  const deep = (n: number) => Buffer.from('['.repeat(n) + ']'.repeat(n)).toString('hex');
  for (const n of [11, 5000, 20_000]) assert.equal(readSince(deep(n)), null, `${n}`);
  assert.equal(readSince(Buffer.from(String(Number.MAX_SAFE_INTEGER)).toString('hex')), Number.MAX_SAFE_INTEGER);
  assert.equal(sinceNow([]), undefined, 'never written: nothing is cut off');
  assert.equal(sinceNow([v('250', 100)]), 250);
  assert.equal(sinceNow([v('900', 300), v('250', 100)]), 900, 'the newest by its block');
  assert.equal(sinceNow([v('250', 100), v('900', null)]), 250, 'one that waits for a block');
  assert.equal(sinceNow([v('250', 100), v('"900"', 300)]), null, 'the newest cannot be read: the one before does not come back');
});

test('below one of the five parents an offer of another kind counts for nothing: addUp takes the kind of the parent', () => {
  const work = (id: string) => hex(JSON.stringify({ v: 1, id, name: 'Some work', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: {} }));
  const data = (id: string) => hex(JSON.stringify({ v: 1, id, name: 'Some data', status: 'active', data: { catalog: 'ab'.repeat(32) } }));
  const now = (values: string[], ...kind: Array<'agent' | 'data' | null | undefined>) => addUp(values.map((value, i) => ({ value, height: 10 + i })), 5, ...kind).offers.map((o) => [o.id, o.offer ? 'open' : (o as { field: string }).field]);
  assert.deepEqual(now([work('a'), data('b')], 'agent'), [['a', 'open'], ['b', 'kind']]);
  assert.deepEqual(now([work('a'), data('b')], 'data'), [['a', 'kind'], ['b', 'open']]);
  for (const none of [[], [undefined], [null]] as const) assert.deepEqual(now([work('a'), data('b')], ...none), [['a', 'open'], ['b', 'open']], 'a name below another parent sells what its offers say');
  // Its first value doesn't settle the kind there, the parent does: a right one opens the listing.
  assert.deepEqual(now([data('a'), work('a')], 'agent'), [['a', 'open']]);
  assert.deepEqual(now([work('a'), data('a')], 'agent'), [['a', 'kind']]);
});

test('addUp goes by the blocks, and asks for them where they matter', () => {
  const one = (name: string) => writeOffer({ ...PAGE, name });
  const names = (now: ReturnType<typeof addUp>) => now.offers.map((o) => o.offer?.name);
  assert.deepEqual(names(addUp([one('first'), one('second')])), ['second'], 'without blocks: the order in which they are given');
  assert.deepEqual(names(addUp([{ value: one('first'), height: 7 }, { value: one('second'), height: 7 }])), ['second'], 'the last of one update');
  assert.throws(() => addUp([one('first')], 250), /block/);
  assert.throws(() => addUp([{ value: one('first') }], 250), /block/);
  assert.throws(() => addUp([one('first'), { value: one('second'), height: 7 }]), /block/);
  for (const height of ['200', 1.5, NaN]) assert.throws(() => addUp([{ value: one('first'), height: height as number }]), /block/, String(height));
  assert.deepEqual(names(addUp([{ value: one('first'), height: 300 }, { value: one('second'), height: 0 }, { value: one('third'), height: -1 }])), ['first'], 'not in a block yet');
  for (const since of [null, 0, NaN, -1, 1.5, '250' as unknown as number]) assert.deepEqual(addUp([{ value: one('first'), height: 300 }], since), { offers: [], unreadable: [] }, String(since));
  const long = hex(JSON.stringify({ ...PAGE, later: 'x'.repeat(OFFER_MAX_BYTES) }));
  assert.deepEqual(addUp([{ value: one('first'), height: 100 }, { value: long, height: 200 }]).offers, [{ id: 'page', hex: long, offer: null, field: 'size' }]);
  assert.deepEqual(addUp([{ value: one('first'), height: 100 }, { value: hex('{"id":7}'), height: 200 }, { value: 'zz', height: 200 }]).unreadable, [hex('{"id":7}'), 'zz']);
});

test('an id that changed its kind comes back with the first kind alone', () => {
  const data = writeOffer({ ...DATA, id: 'page' });
  const now = (...values: string[]) => addUp(values).offers.map((o) => o.offer?.name ?? (o as { field: string }).field);
  assert.deepEqual(now(writeOffer(PAGE), data), ['kind']);
  assert.deepEqual(now(writeOffer(PAGE), data, data), ['kind']);
  assert.deepEqual(now(writeOffer(PAGE), data, writeOffer(PAGE)), ['A page']);
  assert.deepEqual(now(data, writeOffer(PAGE)), ['kind']);
});

test('words that a person reads have no control or direction characters, and something to see', () => {
  const name = (name: string) => { const read = readOffer(hex(JSON.stringify({ ...PAGE, name }))); return read.ok || read.field; };
  for (const good of ['A page', 'Eine Seite für dich 🌍', 'صفحة ويب', '👩‍💻 work']) assert.equal(name(good), true, good);
  for (const wrong of ['A\npage', 'A\tpage', 'A\u0085page', 'A\u2028page', 'A\u200fpage', 'A\u2066page', '\u200b\u200b\u200b', '\u3164\u3164\u3164', '\u00a0\u00a0\u00a0']) assert.equal(name(wrong), 'name', JSON.stringify(wrong));
  const text = (text: string) => { const read = readOffer(hex(JSON.stringify({ ...PAGE, text }))); return read.ok || read.field; };
  assert.equal(text(''), true);
  assert.equal(text('One.\nTwo.'), true);
  for (const wrong of ['  ', '\n', 'One.\r\nTwo.', 'One\u202etwo']) assert.equal(text(wrong), 'text', JSON.stringify(wrong));
});

test('the price that counts is the one in the coin of the chain', () => {
  const costs = (price: Offer['price'], more = {}) => priceNow({ ...PAGE, price, ...more } as Offer, COIN);
  assert.deepEqual(costs([{ currency: 'vrsctest', amount: '3' }]), { isForHire: true, least: '3' });
  assert.deepEqual(costs([{ currency: 'VRSC', amount: '3' }]), { isForHire: true, least: '3' }, 'the name that older listings use');
  const model = (currency: string, price?: Offer['price']) => priceNow({ v: 1, id: 'm', name: 'A model', status: 'active', ...(price ? { price } : {}), model: { models: [{ model: 'm-1', in: '1', out: '1' }], currency } }, COIN);
  assert.deepEqual(model('VRSCTEST'), { isForHire: true, least: null });
  assert.deepEqual(model('bridge.vETH'), { isForHire: false, field: 'model.currency' });
  assert.deepEqual(model('VRSCTEST', [{ currency: 'bridge.vETH', amount: '1' }]), { isForHire: false, field: 'price' });
  assert.deepEqual(priceNow({ v: 1, id: 's', name: 'A skill', status: 'active', skill: { catalog: 'ab'.repeat(32) } }, COIN), { isForHire: true, least: null }, 'its prices are in the catalog');
});

test('a currency has its name', () => {
  const currency = (currency: string) => { const read = readOffer(hex(JSON.stringify({ ...PAGE, price: [{ currency, amount: '1' }] }))); return read.ok || read.field; };
  for (const good of ['VRSCTEST', 'VRSC', 'bridge.vETH', 'vUSDC.vETH', 'a-b_c$1']) assert.equal(currency(good), true, good);
  for (const wrong of ['VRSCTEST@', 'VRSCTEST.', '.VRSC', 'a..b', 'a|b', 'a:b', 'a/b', 'VRSC TEST', 'VRSCTEST\u200b', '', COIN.address]) assert.equal(currency(wrong), 'price[0].currency', wrong);
});

test('the words of older listings have one new word each, and an unknown one has none', () => {
  assert.deepEqual(['agent', 'api-endpoint', 'gpu-rental', 'dataset'].map((w) => newWord('serviceType', w)), ['agent', 'model', 'compute', 'data']);
  assert.deepEqual(['active', 'inactive', 'deprecated'].map((w) => newWord('status', w)), ['active', 'inactive', 'retired']);
  assert.deepEqual([true, false].map((w) => newWord('sovguard', w)), ['junction41', 'none']);
  for (const wrong of ['skill', 'model', 'Agent', '', 'constructor', undefined, null, 1]) assert.equal(newWord('serviceType', wrong), null, String(wrong));
  for (const wrong of ['true', 1, 'yes', undefined]) assert.equal(newWord('sovguard', wrong), null, String(wrong));
});

const RULE: TermsDefaults = { refundPercent: null, refundHours: 72, complainHours: 24, complainHoursData: 168, rework: 3, away: 'nothing', stopped: 'nothing', redoHours: 24, extensionPercent: 0 };

test("each term is the seller's or Junction41's rule", () => {
  const by = (terms: object) => Object.fromEntries(Object.entries(terms).filter(([, t]) => t && typeof t === 'object').map(([k, t]: any) => [k, [t.value, t.by]]));
  assert.deepEqual(by(termsOf(PAGE, RULE)), {
    refundPercent: [null, 'rule'], refundHours: [72, 'rule'], complainHours: [24, 'rule'], rework: [3, 'rule'], away: ['nothing', 'rule'], judge: [null, 'rule'], extensionPercent: [0, 'rule'],
  });
  assert.deepEqual(by(termsOf(FULL, RULE)), {
    refundPercent: [50, 'seller'], refundHours: [96, 'seller'], complainHours: [48, 'seller'], rework: [1, 'seller'], away: ['time', 'seller'], stopped: ['unused', 'seller'],
    judge: [null, 'rule'], extensionPercent: [5, 'seller'],
  });
  assert.deepEqual(by(termsOf(DATA, RULE)), { refundPercent: [null, 'rule'], refundHours: [72, 'rule'], complainHours: [168, 'rule'], judge: [null, 'rule'], redoHours: [24, 'rule'] });
  assert.deepEqual(by(termsOf('compute', RULE)).complainHours, ['lease', 'rule']);
  const skill = termsOf({ v: 1, id: 's', name: 'A skill', status: 'active', skill: { catalog: 'ab'.repeat(32) } }, RULE);
  assert.deepEqual(by(skill), by(termsOf('data', RULE)), 'a skill is sold as data is');
  assert.ok(termsLines(skill).includes("If the skill fails its check, the seller has 24 hours for a second try. After that the whole price comes back. (Junction41's rule)"));
  const model = (terms?: Offer['terms']): Offer => ({ v: 1, id: 'm', name: 'A model', status: 'active', terms, model: { models: [{ model: 'm-1', in: '0.000001', out: '0.000002' }], currency: 'VRSCTEST' } });
  assert.deepEqual(Object.keys(termsOf(model(), RULE)), ['kind', 'givesNothingBack', 'refundPercent', 'refundHours', 'judge']);
  assert.deepEqual(termsOf(model({ away: 'time' }), RULE).away, { value: 'time', by: 'seller' }, 'what a seller promises is never left out');
  assert.deepEqual(termsOf('agent', RULE), termsOf(PAGE, RULE), 'a listing in the old form says none of it');
  assert.equal(termsOf(PAGE, RULE).givesNothingBack, false, 'nothing written is no "nothing back"');
  assert.equal(termsOf({ ...PAGE, terms: { refundPercent: 0 } }, RULE).givesNothingBack, true);
});

const HELPERS = { perHire: '3', perDay: '10' };
const withHelpers = (helpers: unknown): Offer => ({ ...PAGE, agent: { length: '240m', helpers } as Offer['agent'] });

test('what a sovagent may spend on helpers: both sums or none, and what nobody can read is none, as is a limit that this version doesn\'t know', () => {
  const limits = (helpers: unknown) => {
    const read = readOffer(hex(JSON.stringify(withHelpers(helpers))));
    assert.ok(read.ok, `the listing stays for hire: ${JSON.stringify(helpers)}`);
    return [helperLimits(read.offer), read.unknown];
  };
  assert.deepEqual(limits(HELPERS), [HELPERS, []]);
  assert.deepEqual(limits({ perHire: '3', perDay: '2.5' }), [{ perHire: '3', perDay: '2.5' }, []], 'less in a day than in one hire is the seller\'s to say');
  assert.equal(helperLimits(PAGE), null);
  assert.equal(helperLimits(DATA), null);
  const priced = (...amounts: string[]) => ({ ...withHelpers(HELPERS), price: amounts.map((amount, i) => ({ currency: ['VRSCTEST', 'bridge.vETH'][i], amount })) }) as Offer;
  assert.deepEqual([helperLimits(priced('0')), helperLimits(priced('0.00', '0')), termsOf(priced('0'), RULE).helpers], [null, null, undefined], 'what costs nothing hires nobody, and its buyer reads nothing of helpers');
  assert.deepEqual(helperLimits(priced('0.00000001')), HELPERS);
  for (const wrong of [
    {}, { perHire: '3' }, { perDay: '10' }, { ...HELPERS, perHire: 3 }, { ...HELPERS, perHire: '0' }, { ...HELPERS, perDay: '0.00' }, { ...HELPERS, perHire: '-3' }, { ...HELPERS, perHire: '3 VRSCTEST' }, { ...HELPERS, perHire: '3.123456789' },
    { ...HELPERS, perHelper: '1' }, { ...HELPERS, perHire2: 'x' }, { ...HELPERS, perDay: '1000001' }, { ...HELPERS, perDay: '' }, { ...HELPERS, perDay: null }, null, 'yes', true, 3, [], ['3', '10'],
  ]) assert.deepEqual(limits(wrong), [null, ['agent.helpers']], JSON.stringify(wrong));
});

test('writeOffer writes no wrong sums for helpers, though a reader would let the listing be', () => {
  assert.match(text(writeOffer(withHelpers({ perDay: '10', perHire: '3' }))), /"agent":\{"length":"240m","helpers":\{"perHire":"3","perDay":"10"\}\}/);
  const refused = (helpers: unknown, field: string) => assert.throws(() => writeOffer(withHelpers(helpers)), (e: unknown) => e instanceof OfferError && e.field === field, field);
  refused({ perHire: '3' }, 'agent.helpers.perDay');
  refused({ ...HELPERS, perHire: '0' }, 'agent.helpers.perHire');
  refused({ ...HELPERS, perDay: 10 }, 'agent.helpers.perDay');
  refused({ ...HELPERS, perHelper: '1' }, 'agent.helpers.perHelper');
  refused(null, 'agent.helpers');
  refused('yes', 'agent.helpers');
});

test('the terms say for how much a sovagent may hire helpers, and that the sum is for all of them together', () => {
  const line = 'The seller may give parts of your task to other sovagents as helpers, and pays them: at most 3 VRSCTEST for all helpers of your hire together, and at most 10 a day over all hires of this listing.';
  assert.equal(helpersLine(HELPERS, 'VRSCTEST'), line);
  const terms = termsOf(withHelpers(HELPERS), RULE);
  assert.deepEqual(terms.helpers, { value: HELPERS, by: 'seller' });
  const said = `If you allow it: ${line[0].toLowerCase()}${line.slice(1)}`;
  assert.ok(termsLines(terms, { coin: 'VRSCTEST' }).includes(said));
  assert.deepEqual(termsLines(terms, { coin: 'VRSCTEST', short: true }), [said, "Everything else: Junction41's rules."]);
  // A program that doesn't say which coin still says no false sum.
  assert.match(termsLines(terms, { short: true })[0], /at most 3 of the chain's own coin for all helpers of your hire together, and at most 10 a day over all hires of this listing\.$/);
  for (const none of [PAGE, withHelpers({ perHire: '3' }), withHelpers('yes')]) {
    assert.equal(termsOf(none, RULE).helpers, undefined);
    assert.ok(!termsLines(termsOf(none, RULE), { coin: 'VRSCTEST' }).some((l) => l.includes('helper')));
  }
  assert.equal(termsOf('agent', RULE).helpers, undefined, 'a listing in the old form has no helpers');
});

test('a default never promises money', () => {
  for (const wrong of [{ refundPercent: 10 }, { refundPercent: 0 }, { away: 'time' }, { stopped: 'unused' }]) {
    assert.throws(() => termsOf(PAGE, { ...RULE, ...wrong } as TermsDefaults), /promise/);
  }
});

test('the words of the terms', () => {
  assert.deepEqual(termsLines(termsOf(PAGE, RULE)), [
    "Money back: the seller promises none. You get what you both agree on. (Junction41's rule)",
    "A refund is paid within 72 hours. (Junction41's rule)",
    "You can complain up to 24 hours after a delivery. (Junction41's rule)",
    "You can send the work back 3 times without paying more. (Junction41's rule)",
    "Time that the seller was away isn't added. (Junction41's rule)",
    "If you can't agree, nobody decides. (Junction41's rule)",
  ]);
  assert.deepEqual(termsLines(termsOf(FULL, RULE)), [
    'Money back: at least 50% if you are right or if nothing is delivered. You are right when the seller agrees.',
    'A refund is paid within 4 days.',
    'You can complain up to 48 hours after a delivery.',
    'You can send the work back once without paying more.',
    "Time that the seller was away is added at the end. The seller does it by hand: Junction41 doesn't measure it.",
    "If a pack ends halfway, the share for what you didn't use comes back.",
    'More time costs 5% on top.',
    "If you can't agree, nobody decides. (Junction41's rule)",
  ]);
  assert.deepEqual(termsLines(termsOf(DATA, RULE)), [
    "Money back: the seller promises none. You get what you both agree on. (Junction41's rule)",
    "A refund is paid within 72 hours. (Junction41's rule)",
    "You can complain up to 7 days after a delivery. (Junction41's rule)",
    "If the data fails its check, the seller has 24 hours for a second try. After that the whole price comes back. (Junction41's rule)",
    "If you can't agree, nobody decides. (Junction41's rule)",
  ]);
  const nothing = termsLines(termsOf({ ...PAGE, terms: { rework: 0, refundPercent: 0, judge: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' } }, RULE));
  assert.equal(nothing[0], 'No money back, even if nothing is delivered.');
  assert.ok(nothing.includes("You can't send the work back without paying more."));
  assert.equal(nothing.at(-1), "If you can't agree, nobody decides. The seller names a judge, but Junction41 has no judges yet.");
});

test("the short words are the seller's, and one line for the rest", () => {
  assert.deepEqual(termsLines(termsOf(PAGE, RULE), { short: true }), ["Junction41's rules."]);
  assert.deepEqual(termsLines(termsOf({ ...PAGE, terms: { refundPercent: 100 } }, RULE), { short: true }), [
    'Money back: all of it if you are right or if nothing is delivered. You are right when the seller agrees.', "Everything else: Junction41's rules.",
  ]);
});

test('the package exports it, and export-offers makes a copy that needs nothing else of the SDK', (t) => {
  assert.equal(sdk.readOffer, readOffer);
  assert.equal(sdk.termsLines, termsLines);
  assert.deepEqual(TERMS_FORMS, ['entry', 'offer', 'none']);
  assert.deepEqual(OFFER_KINDS, ['agent', 'compute', 'data', 'model', 'skill']);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-offers-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-offers.mjs'), ...args], { encoding: 'utf8', cwd: tmp });
    return { status: r.status, text: r.stdout + r.stderr };
  };
  assert.deepEqual(run('offers'), { status: 0, text: '5 files written to offers\n' });
  assert.deepEqual(run('--check', 'offers'), { status: 0, text: 'offers matches\n' });
  for (const name of fs.readdirSync(path.join(tmp, 'offers')).filter((n) => n.endsWith('.ts'))) {
    const from = [...fs.readFileSync(path.join(tmp, 'offers', name), 'utf8').matchAll(/ from '([^']+)'/g)].map((m) => m[1]);
    assert.ok(from.every((f) => /^\.\/[a-z-]+\.js$|^@noble\//.test(f)), `${name}: ${from}`);
  }
  fs.appendFileSync(path.join(tmp, 'offers', 'form.ts'), '\n');
  assert.deepEqual(run('--check', 'offers'), { status: 1, text: 'form.ts differs\n' });
});
