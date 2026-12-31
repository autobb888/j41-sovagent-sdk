/**
 * The fields that came to an offer with 2.27: strict where one is written, forgiving where one is read. An offer that 2.26 wrote is never closed
 * by them, and every new field leaves the listing open for a program that still has 2.26 (test/fixtures/sdk-2.26.0).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as sdk from '../src/index.js';
import { OfferError, limitsLine, offerSays, offerWrongAt, readOffer, termsLines, termsOf, writeOffer, type Offer, type TermsDefaults } from '../src/offers/index.js';
// @ts-expect-error: the released files have no types here
import * as released from './fixtures/sdk-2.26.0/offers/index.js';

const hex = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
const json = (value: string) => JSON.parse(Buffer.from(value, 'hex').toString('utf8'));
const CATALOG = 'ab'.repeat(32);
const PRICE = [{ currency: 'VRSCTEST', amount: '0.5' }];
const base = { v: 1, name: 'One of them', status: 'active' } as const;
const WORK: Offer = { ...base, id: 'work', price: PRICE, agent: { length: '240m' } };
const COMPUTER: Offer = { ...base, id: 'computer', price: PRICE, compute: { length: '60m' } };
const DATA: Offer = { ...base, id: 'data', data: { catalog: CATALOG } };
const SKILL: Offer = { ...base, id: 'skill', skill: { catalog: CATALOG } };
const MODEL: Offer = { ...base, id: 'model', model: { models: [{ model: 'm-1', in: '0.000001', out: '0.000002' }], currency: 'VRSCTEST' } };
const RULE: TermsDefaults = { refundPercent: null, refundHours: 72, complainHours: 24, complainHoursData: 168, rework: 3, away: 'nothing', stopped: 'nothing', redoHours: 24, extensionPercent: 0, pause: null };
/** The offer with a value at a path, as `terms.pause.minutes`. */
function put(offer: Offer, at: string, value: unknown): any {
  const copy = JSON.parse(JSON.stringify(offer));
  const steps = at.split('.');
  const last = steps.pop()!;
  let place = copy;
  for (const step of steps) place = place[step] ??= {};
  place[last] = value;
  return copy;
}

const PAUSE = { minutes: 60, times: 3, fee: '0.25' };
/** field → [for which offers, right values, wrong values with the place that the writer names, what counts of the first right one] */
const FIELDS: Array<[at: string, offers: Offer[], right: unknown[], wrong: Array<[unknown, string]>, says: keyof ReturnType<typeof offerSays>, counts: unknown]> = [
  ['terms.pause', [WORK, COMPUTER], [PAUSE, { minutes: 1, times: 1 }, { minutes: 10080, times: 10, fee: '0' }], [
    [{ ...PAUSE, minutes: 0 }, 'terms.pause.minutes'], [{ ...PAUSE, minutes: 10081 }, 'terms.pause.minutes'], [{ ...PAUSE, minutes: '60' }, 'terms.pause.minutes'], [{ times: 3 }, 'terms.pause.minutes'],
    [{ ...PAUSE, times: 0 }, 'terms.pause.times'], [{ ...PAUSE, times: 11 }, 'terms.pause.times'], [{ minutes: 60 }, 'terms.pause.times'], [{ ...PAUSE, times: 1.5 }, 'terms.pause.times'],
    [{ ...PAUSE, by: 'seller' }, 'terms.pause.by'], [{ ...PAUSE, fee: 0.25 }, 'terms.pause.fee'], [{ ...PAUSE, fee: '0.123456789' }, 'terms.pause.fee'], [{ ...PAUSE, fee: '-1' }, 'terms.pause.fee'], [{ ...PAUSE, fee: '1 VRSCTEST' }, 'terms.pause.fee'],
    [true, 'terms.pause'], [null, 'terms.pause'], [60, 'terms.pause'], [[], 'terms.pause'],
  ], 'pause', PAUSE],
  ['terms.redoHours', [DATA, SKILL], [48, 1, 72], [[0, 'terms.redoHours'], [73, 'terms.redoHours'], ['48', 'terms.redoHours'], [1.5, 'terms.redoHours'], [null, 'terms.redoHours']], 'redoHours', 48],
  ['agent.tokens', [WORK], [50000, 1], [[0, 'agent.tokens'], [-1, 'agent.tokens'], [1.5, 'agent.tokens'], ['50000', 'agent.tokens'], [null, 'agent.tokens']], 'tokens', 50000],
  ['agent.speaks', [WORK], [['en', 'pt-BR', 'zh-Hant'], []], [[['English'], 'agent.speaks[0]'], [['en', 'EN'], 'agent.speaks[1]'], [['pt-br'], 'agent.speaks[0]'], [['en', 'de', 'en'], 'agent.speaks[2]']], 'speaks', ['en', 'pt-BR', 'zh-Hant']],
  ['buyerSovguard', [WORK, COMPUTER, DATA, SKILL, MODEL], ['not-junction41'], [['none', 'buyerSovguard'], ['junction41', 'buyerSovguard'], [true, 'buyerSovguard'], ['', 'buyerSovguard'], [null, 'buyerSovguard']], 'buyerSovguard', 'not-junction41'],
  ['compute.machine', [COMPUTER], [{ gpu: 'NVIDIA GeForce RTX 4090', count: 2, vramGb: 24, cpu: 'AMD EPYC 7B13', cores: 64, ramGb: 256, diskGb: 2000, region: 'DE' }], [
    [{ cores: 0 }, 'compute.machine.cores'], [{ cores: '64' }, 'compute.machine.cores'], [{ cores: 1.5 }, 'compute.machine.cores'],
    [{ region: 'Germany' }, 'compute.machine.region'], [{ region: 'de' }, 'compute.machine.region'], [{ region: 'DE-BE' }, 'compute.machine.region'], [{ vramGb: 0 }, 'compute.machine.vramGb'],
    [{ gpu: ' RTX 4090' }, 'compute.machine.gpu'], [{ cpu: 'AMD  EPYC' }, 'compute.machine.cpu'],
  ], 'machine', { gpu: 'NVIDIA GeForce RTX 4090', count: 2, vramGb: 24, cpu: 'AMD EPYC 7B13', cores: 64, ramGb: 256, diskGb: 2000, region: 'DE' }],
  ['model.limits', [MODEL], [{ requestsPerMinute: 60, tokensPerMinute: 100000, atOnce: 4, tokensPerAnswer: 8000 }, { atOnce: 1 }], [
    [{ atOnce: 0 }, 'model.limits.atOnce'], [{ atOnce: '4' }, 'model.limits.atOnce'], [{ tokensPerAnswer: 0.5 }, 'model.limits.tokensPerAnswer'], [{ tokensPerAnswer: null }, 'model.limits.tokensPerAnswer'],
  ], 'limits', { requestsPerMinute: 60, tokensPerMinute: 100000, atOnce: 4, tokensPerAnswer: 8000 }],
];

for (const [at, offers, right, wrong, says, counts] of FIELDS) {
  test(`${at}: written only when it is right, and a wrong one closes nothing`, () => {
    for (const offer of offers) {
      for (const value of right) {
        const written = writeOffer(put(offer, at, value));
        const read = readOffer(written);
        assert.ok(read.ok && read.unknown.length === 0, JSON.stringify(value));
        assert.equal(offerWrongAt(read.offer), null);
        const old = released.readOffer(written);
        assert.ok(old.ok, `open for a program with 2.26: ${JSON.stringify(old)}`);
        assert.deepEqual(released.priceNow(old.offer, { name: 'VRSCTEST' }), sdk.priceNow(read.offer, { name: 'VRSCTEST' }));
      }
      assert.deepEqual(offerSays(put(offer, at, right[0]))[says], counts);
      for (const [value, where] of wrong) {
        const bad = put(offer, at, value);
        assert.throws(() => writeOffer(bad), (e: unknown) => e instanceof OfferError && e.field === where, `${JSON.stringify(value)} at ${where}`);
        assert.equal(offerWrongAt(bad), where);
      }
      // Whatever a 2.26 wrote under the name, which it didn't know: the listing stays open, and what is wrong counts as not there.
      for (const value of [...wrong.map(([v]) => v), 'anything', { a: 1 }, 7]) {
        const bad = put(offer, at, value);
        if (!released.readOffer(hex(bad)).ok) continue;
        assert.ok(readOffer(hex(bad)).ok, `an offer that 2.26 reads: ${JSON.stringify(value)}`);
        assert.ok(readOffer(released.writeOffer(bad)).ok, `an offer that 2.26 wrote: ${JSON.stringify(value)}`);
      }
    }
  });
}

test('a wrong value counts as not there, and is named', () => {
  const read = (offer: any) => { const one = readOffer(hex(offer)); assert.ok(one.ok); return [offerSays(one.offer), one.unknown] as const; };
  for (const [at, offer, value, says] of [
    ['terms.pause', WORK, { minutes: 60 }, 'pause'], ['terms.redoHours', SKILL, 100, 'redoHours'], ['agent.tokens', WORK, 'many', 'tokens'], ['buyerSovguard', DATA, 'yes', 'buyerSovguard'],
  ] as const) {
    const [said, unknown] = read(put(offer, at, value));
    assert.deepEqual([said[says], unknown], [null, [at]], at);
  }
  // Lists and tables: what is right in them counts, the rest doesn't.
  assert.deepEqual(read(put(WORK, 'agent.speaks', ['English', 'en', 'pt-br', 'de', 'en']))[0].speaks, ['en', 'de']);
  assert.deepEqual(read(put(COMPUTER, 'compute.machine', { gpu: 'RTX 4090', cores: 'many', region: 'Europe', vramGb: 0 }))[0].machine, { gpu: 'RTX 4090' });
  assert.deepEqual(read(put(COMPUTER, 'compute.machine', { cores: 'many' }))[1], ['compute.machine.cores']);
  assert.deepEqual(read(put(MODEL, 'model.limits', { requestsPerMinute: 60, atOnce: 'x' }))[0].limits, { requestsPerMinute: 60 });
  assert.deepEqual(read(put(MODEL, 'model.limits', { atOnce: 'x' }))[0].limits, null);
  // Nothing there says nothing, for each kind.
  for (const offer of [WORK, COMPUTER, DATA, SKILL, MODEL]) assert.deepEqual(offerSays(offer), { pause: null, redoHours: null, tokens: null, speaks: [], buyerSovguard: null, machine: null, limits: null, helpers: null });
});

test('a pause without a fee costs nothing to go on, and with a name in it that nobody knows there is none', () => {
  assert.deepEqual(offerSays(put(WORK, 'terms.pause', { minutes: 60, times: 3 })).pause, { minutes: 60, times: 3, fee: '0' });
  const read = readOffer(hex(put(WORK, 'terms.pause', { minutes: 60, times: 3, why: 'x' })));
  // It may narrow what stands beside it, as with agent.helpers. The listing stays open.
  assert.deepEqual(read.ok && [offerSays(read.offer).pause, read.unknown], [null, ['terms.pause']]);
});

test('a field that is for another kind says nothing there, and isn\'t written', () => {
  for (const offer of [DATA, SKILL, MODEL]) {
    const other = put(offer, 'terms.pause', PAUSE);
    assert.equal(offerWrongAt(other), 'terms.pause');
    assert.equal(offerSays(other).pause, null);
    assert.ok(readOffer(hex(other)).ok && released.readOffer(hex(other)).ok);
  }
  for (const offer of [WORK, COMPUTER, MODEL]) {
    const other = put(offer, 'terms.redoHours', 24);
    assert.equal(offerWrongAt(other), 'terms.redoHours');
    assert.equal(offerSays(other).redoHours, null);
    assert.ok(readOffer(hex(other)).ok);
  }
});

test('the time for a second try: data has it under both names with one number, because 2.26 knows only the older one', () => {
  const old = put(DATA, 'data.redo', { hours: 12, why: 'x' });
  assert.equal(offerSays(old).redoHours, 12);
  assert.deepEqual(json(writeOffer(old)), { ...DATA, terms: { redoHours: 12 }, data: { catalog: CATALOG, redo: { hours: 12, why: 'x' } } });
  const said = writeOffer(put(DATA, 'terms.redoHours', 48));
  assert.deepEqual(json(said), { ...DATA, terms: { redoHours: 48 }, data: { catalog: CATALOG, redo: { hours: 48 } } });
  const before = released.readOffer(said);
  assert.deepEqual(released.termsOf(before.offer, RULE).redoHours, { value: 48, by: 'seller' }, 'a program with 2.26 shows the number of the seller');
  assert.equal(writeOffer(json(said)), said, 'written again it is the same');
  // Nothing said is nothing written, and a skill has only the new name.
  assert.deepEqual(json(writeOffer(DATA)), DATA);
  assert.deepEqual(json(writeOffer(put(SKILL, 'terms.redoHours', 48))), { ...SKILL, terms: { redoHours: 48 } });
  const both = put(old, 'terms.redoHours', 48);
  assert.equal(offerSays(both).redoHours, 48, 'the new name counts');
  assert.deepEqual([json(writeOffer(both)).terms, json(writeOffer(both)).data.redo], [{ redoHours: 48 }, { hours: 48, why: 'x' }]);
  assert.equal(offerSays(put(old, 'terms.redoHours', 'x')).redoHours, 12);
  assert.deepEqual(old.data.redo, { hours: 12, why: 'x' }, 'the offer that was given stays as it was');
  assert.deepEqual(termsOf(old, RULE).redoHours, { value: 12, by: 'seller' });
  assert.deepEqual(termsOf(put(SKILL, 'terms.redoHours', 48), RULE).redoHours, { value: 48, by: 'seller' });
  assert.deepEqual(termsOf(SKILL, RULE).redoHours, { value: 24, by: 'rule' });
});

test('known words that nobody writes: read as before, and refused by the writer, but a listing can always be ended', () => {
  for (const [at, value] of [['hosting', { open: true, cut: 20, approval: 'auto' }], ['contract', { a: 1 }], ['terms.judge', 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'], ['terms.away', 'time']] as const) {
    const offer = put(WORK, at, value);
    const read = readOffer(hex(offer));
    assert.ok(read.ok && read.unknown.length === 0, at);
    assert.throws(() => writeOffer(offer), (e: unknown) => e instanceof OfferError && e.field === at, at);
    assert.ok(readOffer(writeOffer({ ...offer, status: 'retired' })).ok, `${at}: retired`);
  }
  assert.ok(writeOffer(put(WORK, 'terms.away', 'nothing')));
  // Nor does a wrong value in a field that came later stand in the way: its seller may never have touched it.
  for (const [offer, at, value] of [[DATA, 'terms.pause', PAUSE], [WORK, 'terms.pause', { minutes: 0, times: 1 }], [DATA, 'terms.redoHours', 100], [COMPUTER, 'compute.machine', { region: 'Germany', cores: 'many' }], [WORK, 'agent.speaks', ['English']], [WORK, 'agent.helpers', { perHire: '1' }]] as const) {
    const ended = { ...put(offer, at, value), status: 'retired' };
    assert.ok(offerWrongAt({ ...ended, status: 'active' })?.startsWith(at), at);
    assert.equal(offerWrongAt(ended), null, at);
    const read = readOffer(writeOffer(ended));
    assert.ok(read.ok && read.offer.status === 'retired', at);
    assert.ok(released.readOffer(writeOffer(ended)).ok, `${at}: for 2.26 too`);
  }
  assert.throws(() => writeOffer({ ...WORK, status: 'retired', price: undefined }), { field: 'price' }, 'what no reader would take is still refused');
});

test('the terms: a pause is the seller\'s, and nobody else gives one', () => {
  assert.deepEqual(termsOf(put(WORK, 'terms.pause', PAUSE), RULE).pause, { value: PAUSE, by: 'seller' });
  for (const offer of [WORK, COMPUTER]) assert.deepEqual(termsOf(offer, RULE).pause, { value: null, by: 'rule' });
  // Asked with the kind alone it is a listing in the older form, which says it with `pauseTTL`: this call can't know it, so it says nothing.
  for (const kind of ['agent', 'compute'] as const) assert.equal(Object.hasOwn(termsOf(kind, RULE), 'pause'), false);
  for (const offer of [DATA, SKILL, MODEL]) assert.equal(termsOf(offer, RULE).pause, undefined);
  // An edition from before says nothing of it here: those hires have what was fixed when they were made.
  const { pause: _pause, ...before } = RULE;
  assert.equal(termsOf(WORK, before).pause, undefined);
  assert.deepEqual(termsOf(put(WORK, 'terms.pause', PAUSE), before).pause, { value: PAUSE, by: 'seller' });
  assert.throws(() => termsOf(WORK, { ...RULE, pause: { minutes: 60, times: 3 } } as unknown as TermsDefaults), /promise/);
});

test('the words for them', () => {
  const lines = (offer: any) => termsLines(termsOf(offer, RULE), { coin: 'VRSCTEST', short: true }).slice(0, -1);
  assert.deepEqual(lines(put(WORK, 'terms.pause', PAUSE)), ['The hire can be paused 3 times, for up to 1 hour each time. Its clock stands still, and going on costs you 0.25 VRSCTEST.']);
  assert.deepEqual(lines(put(COMPUTER, 'terms.pause', { minutes: 90, times: 1 })), ['The hire can be paused once, for up to 1.5 hours. Its clock stands still, and going on costs nothing.']);
  assert.deepEqual(lines(put(WORK, 'agent.tokens', 50000)), ['The price is for up to 50,000 tokens of work.']);
  assert.deepEqual(lines(put(WORK, 'buyerSovguard', 'not-junction41')), ["This seller takes no buyer whose incoming work Junction41's SovGuard reads."]);
  assert.deepEqual(lines(put(MODEL, 'model.limits', { requestsPerMinute: 60, tokensPerMinute: 100000, atOnce: 1, tokensPerAnswer: 8000 })), ['Limits: 60 calls a minute, 100,000 tokens a minute, 1 call at once, 8,000 tokens in one answer.']);
  assert.equal(limitsLine(null), "The listing says nothing about limits: how many calls it takes isn't promised.");
  assert.deepEqual(termsLines(termsOf(WORK, RULE)).filter((l) => /pause|tokens|SovGuard/i.test(l)), [], 'nothing there: no line');
});

test('the package gives them out', () => {
  for (const [name, one] of Object.entries({ limitsLine, offerSays, offerWrongAt })) { assert.equal(typeof one, 'function'); assert.equal((sdk as any)[name], one); }
});

test('the released reader is the one from npm', () => {
  const folder = path.join(__dirname, 'fixtures', 'sdk-2.26.0', 'offers');
  const sha = (name: string) => createHash('sha256').update(fs.readFileSync(path.join(folder, name))).digest('hex');
  assert.deepEqual(Object.fromEntries(fs.readdirSync(folder).sort().map((name) => [name, sha(name)])), {
    'add-up.js': '49827ede5d4924262df2aa727f27781ddae1bd683461e47157bba97daaf1c8b8', 'form.js': '7b2d05302dda2e68e398ae22baf4bcab499ad1155052f327bd23437d7238e088',
    'index.js': '2d916b8377f2e807f4a193d723e825197f94ed22bc45de78f34829d140306b90', 'terms.js': '20b19c07b34240cf279349d98ba32e5abbdbd17b1e0b5f6069d571d90e88154b',
    'words.js': 'd91f3d221de78eaa257c31e04ea9754b74ff00832d91d90c589c2e8c304aac4a',
  });
});
