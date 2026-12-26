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
  OFFER_KINDS, OFFER_MAX_BYTES, OfferError, TERMS_FORMS, addUp, offerHash, offerMinutes, readOffer, readSince, termsLines, termsOf, writeOffer,
  type Offer, type TermsDefaults,
} from '../src/offers/index.js';

const ROOT = path.join(__dirname, '..');
const ODD = path.join(ROOT, 'rules', 'odd', 'offers');
const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');
const text = (value: string) => Buffer.from(value, 'hex').toString('utf8');
const odd = fs.readdirSync(ODD).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, name), 'utf8')) }));
const PAGE: Offer = { v: 1, id: 'page', name: 'A page', status: 'active', price: [{ currency: 'VRSCTEST', amount: '0.5' }], agent: { hours: 4 } };
const DATA: Offer = { v: 1, id: 'weather', name: 'Weather', status: 'active', data: { catalog: 'ab'.repeat(32) } };
const FULL: Offer = {
  v: 1, id: 'page-1', name: 'Eine Seite für dich 🌍', text: 'One page.\nWith two lines.', category: 'writing', status: 'active',
  price: [{ currency: 'VRSCTEST', amount: '0.5' }, { currency: 'bridge.vETH', amount: '12.50' }], sovguard: 'none',
  terms: { refundPercent: 50, refundHours: 96, complainHours: 48, rework: 1, away: 'time', stopped: 'unused' },
  packs: [{ id: 'fifty', name: '50 questions', unit: 'question', units: 50, days: 30, price: { currency: 'VRSCTEST', amount: '5' } }],
  hosting: { open: true, cut: 20, approval: 'auto' }, contract: { pass: true },
  agent: { hours: 1.5, type: 'autonomous', models: ['m-1'], can: ['write'], speaks: ['en'], extensionPercent: 5 },
};

for (const one of odd.filter((o) => o.read)) {
  test(`rules/odd/offers/${one.name}: ${one.what}`, () => {
    const read = readOffer(hex(one.text));
    assert.deepEqual(read.ok ? { ok: true, unknown: read.unknown } : { refused: read.refused, field: read.field }, one.read);
    if (read.ok) assert.deepEqual(read.offer, JSON.parse(one.text));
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
  assert.ok(odd.length >= 32);
  assert.deepEqual(odd.filter((o) => !!o.read === !!o.counts), []);
});

test('writeOffer writes the fields in their order, unknown ones last and as they came, and reads back the same', () => {
  const mixed = Object.fromEntries(Object.entries({ later: { b: 1, a: [2, null] }, ...FULL, terms: { why: 'x', ...FULL.terms, rework: 0 } }).reverse());
  const written = writeOffer(mixed as unknown as Offer);
  assert.match(text(written), /^\{"v":1,"id":"page-1","name":"Eine Seite für dich 🌍","text":"One page\.\\nWith two lines\.","category":"writing","status":"active","price":\[\{"currency"/);
  assert.match(text(written), /"terms":\{"refundPercent":50,"refundHours":96,"complainHours":48,"rework":0,"away":"time","stopped":"unused","why":"x"\}/);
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
  const compute = (period: string) => readOffer(hex(JSON.stringify({ v: 1, id: 'gpu', name: 'A computer', status: 'active', price: PAGE.price, compute: { period } })));
  for (const [period, minutes] of [['60m', 60], ['24h', 1440], ['7d', 10080]] as const) {
    const read = compute(period);
    assert.equal(read.ok && offerMinutes(read.offer), minutes, period);
  }
  for (const period of ['59m', '8d', '0h', '1.5h', '1w', '']) assert.deepEqual(compute(period), { ok: false, refused: true, field: 'compute.period' }, period);
});

test('listing.since is a block number and nothing else', () => {
  assert.equal(readSince(hex('1234567')), 1234567);
  for (const wrong of ['0', '-1', '1.5', '"12"', '1e3', '0012', 'null', '']) assert.equal(readSince(hex(wrong)), null, wrong);
  assert.equal(readSince(undefined), null);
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
  const model = (terms?: Offer['terms']): Offer => ({ v: 1, id: 'm', name: 'A model', status: 'active', terms, model: { models: [{ model: 'm-1', in: '0.000001', out: '0.000002' }], currency: 'VRSCTEST' } });
  assert.deepEqual(Object.keys(termsOf(model(), RULE)), ['kind', 'givesNothingBack', 'refundPercent', 'refundHours', 'judge']);
  assert.deepEqual(termsOf(model({ away: 'time' }), RULE).away, { value: 'time', by: 'seller' }, 'what a seller promises is never left out');
  assert.deepEqual(termsOf('agent', RULE), termsOf(PAGE, RULE), 'a listing in the old form says none of it');
  assert.equal(termsOf(PAGE, RULE).givesNothingBack, false, 'nothing written is no "nothing back"');
  assert.equal(termsOf({ ...PAGE, terms: { refundPercent: 0 } }, RULE).givesNothingBack, true);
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
  assert.deepEqual(run('offers'), { status: 0, text: '4 files written to offers\n' });
  assert.deepEqual(run('--check', 'offers'), { status: 0, text: 'offers matches\n' });
  for (const name of fs.readdirSync(path.join(tmp, 'offers')).filter((n) => n.endsWith('.ts'))) {
    const from = [...fs.readFileSync(path.join(tmp, 'offers', name), 'utf8').matchAll(/ from '([^']+)'/g)].map((m) => m[1]);
    assert.ok(from.every((f) => /^\.\/[a-z-]+\.js$|^@noble\//.test(f)), `${name}: ${from}`);
  }
  fs.appendFileSync(path.join(tmp, 'offers', 'form.ts'), '\n');
  assert.deepEqual(run('--check', 'offers'), { status: 1, text: 'form.ts differs\n' });
});
