/** The signed order of a hire that Junction41 can read, `J41-HIRE|v:1`: written, read, and refused if anything in it isn't as it has to be. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  HIRE_LINE_MAX, HireTextError, buildHireAcceptV1, buildHireV1, hireFee, hireRef, listingTermsHash, offerHash, readHireAcceptV1, readHireV1, TERMS_FORMS, wordsHash, writeOffer,
} from '../src/index';
import { HIRE_FORMS, isOfferId } from '../src/sealed-hire/format/fields';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const h64 = (two: string) => two.repeat(32);
const refused = (code: string, field?: string) => (e: unknown) => {
  assert.ok(e instanceof HireTextError, String(e));
  assert.equal(e.code, code);
  if (field !== undefined) assert.equal(e.field, field);
  assert.doesNotMatch(e.message, /sealed/);
  return true;
};
const FACTS = {
  from: BUYER, to: SELLER, service: 'Code review', form: 'entry' as const, termsHash: h64('1a'), hireNonce: h64('2b'), wordsHash: h64('3c'), amount: 12.5, fee: '0.62500', currency: 'VRSCTEST',
  payTo: 'RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g', sovguardToBuyer: 'j41' as const, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: 1766469600,
};
const END = '|I request this job and agree to pay upfront before work begins.';
const LINE = `J41-HIRE|v:1|From:${BUYER}|To:${SELLER}|Svc:Code review|Form:entry|Terms:${h64('1a')}|HireNonce:${h64('2b')}|Words:${h64('3c')}`
  + `|Amt:12.5 VRSCTEST|Fee:0.625 VRSCTEST|PayTo:RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g|SG-ToBuyer:j41|SG-ToSeller:-|DataTerms:-|Bounty:-|Ts:1766469600${END}`;

test('the order, letter for letter, and back', () => {
  assert.equal(buildHireV1(FACTS), LINE);
  assert.deepEqual(readHireV1(LINE), { ...FACTS, amount: '12.5', fee: '0.625' });
});

test('its three forms: an entry on the chain, an offer on the chain, and a listing that is on no chain', () => {
  assert.deepEqual([...HIRE_FORMS], [...TERMS_FORMS]);
  const offer = { ...FACTS, form: 'offer' as const, service: 'code-review' };
  assert.equal(buildHireV1(offer), LINE.replace('Svc:Code review|Form:entry', 'Svc:code-review|Form:offer'));
  assert.equal(readHireV1(buildHireV1(offer)).form, 'offer');
  const none = { ...FACTS, form: 'none' as const, termsHash: null };
  assert.equal(buildHireV1(none), LINE.replace(`Form:entry|Terms:${h64('1a')}`, 'Form:none|Terms:-'));
  assert.equal(readHireV1(buildHireV1(none)).termsHash, null);
});

test('only an order that says that nothing is on the chain has no terms, and an offer is named by its id', () => {
  for (const form of ['entry', 'offer'] as const) {
    assert.throws(() => buildHireV1({ ...FACTS, form, service: 'code-review', termsHash: null }), refused('HIRE_VALUE', 'Terms'));
    assert.throws(() => readHireV1(LINE.replace('Code review|Form:entry', `code-review|Form:${form}`).replace(h64('1a'), '-')), refused('HIRE_LINE', 'Terms'));
  }
  assert.throws(() => buildHireV1({ ...FACTS, form: 'none' }), refused('HIRE_VALUE', 'Terms'));
  assert.throws(() => readHireV1(LINE.replace('Form:entry', 'Form:none')), refused('HIRE_LINE', 'Terms'));
  for (const service of ['Code review', 'Code-review', '-a', 'a'.repeat(33), '']) assert.throws(() => buildHireV1({ ...FACTS, form: 'offer', service }), refused('HIRE_VALUE', 'Svc'));
  assert.throws(() => readHireV1(LINE.replace('Form:entry', 'Form:offer')), refused('HIRE_LINE', 'Svc'));
  assert.throws(() => readHireV1(LINE.replace('Form:entry', 'Form:-')), refused('HIRE_LINE', 'Form'));
});

test('an id that an offer can have is one that the order takes, and no other', () => {
  for (const id of ['a', 'code-review', '0-x', 'a'.repeat(32), 'a'.repeat(33), '-a', 'A', 'a b', 'a.b', '']) {
    const offer = { v: 1, id, name: 'One page', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: { length: '60m' } };
    let ok = true;
    try { writeOffer(offer as any); } catch { ok = false; }
    assert.equal(isOfferId(id), ok, JSON.stringify(id));
  }
});

test('the hashes of an entry and of an offer are the ones that stand in it', () => {
  assert.equal(readHireV1(buildHireV1({ ...FACTS, termsHash: listingTermsHash({ name: 'Code review', price: 12.5 }) })).termsHash, listingTermsHash({ price: 12.5, name: 'Code review' }));
  assert.equal(readHireV1(buildHireV1({ ...FACTS, form: 'offer', service: 'x', termsHash: offerHash('7b7d') })).termsHash, createHash('sha256').update('{}').digest('hex'));
});

test('amounts have up to eight decimals, and more are refused, not rounded', () => {
  for (const [amount, text] of [[0.00000001, '0.00000001'], ['1.23456789', '1.23456789'], [0, '0'], ['10.50', '10.5']] as const) {
    const line = buildHireV1({ ...FACTS, amount, fee: hireFee(amount) });
    assert.ok(line.includes(`|Amt:${text} VRSCTEST|`), line);
    assert.equal(readHireV1(line).amount, text);
  }
  for (const amount of [0.000000001, '1.234567891', -1, NaN, 1e10, '1e3', '', undefined]) assert.throws(() => buildHireV1({ ...FACTS, amount } as any), refused('HIRE_VALUE', 'Amt'));
  assert.throws(() => readHireV1(LINE.replace('Amt:12.5 ', 'Amt:12.50 ')), refused('HIRE_LINE', 'Amt'));
  assert.throws(() => readHireV1(LINE.replace('Amt:12.5 ', 'Amt:12.123456789 ')), refused('HIRE_LINE', 'Amt'));
});

test('the fee is 5 % to the satoshi, and a half satoshi is rounded up', () => {
  for (const [amount, fee] of [[12.5, '0.625'], ['0.0000001', '0.00000001'], ['0.00000009', '0'], ['0.0000003', '0.00000002'], ['0.00000029', '0.00000001'], ['1.23456789', '0.06172839'], ['9999999999.12345678', '499999999.95617284'], [0, '0']] as const) {
    assert.equal(hireFee(amount), fee, String(amount));
  }
  assert.throws(() => hireFee('1.123456789'), refused('HIRE_VALUE', 'Amt'));
});

test('only the coin of the chain is written, by its name', () => {
  const { currencies } = JSON.parse(readFileSync(new URL('../rules/defaults.json', import.meta.url), 'utf8'));
  const own = currencies.find((c: any) => c.isOwnCoin);
  assert.equal(readHireV1(buildHireV1({ ...FACTS, currency: own.name })).currency, own.name);
  for (const currency of [own.address, `${own.name}@`, 'vrsctest', 'BTC', '', undefined]) assert.throws(() => buildHireV1({ ...FACTS, currency } as any), refused('HIRE_VALUE', 'Amt'));
  assert.throws(() => readHireV1(LINE.replaceAll('VRSCTEST', own.address)), refused('HIRE_LINE', 'Amt'));
  assert.throws(() => readHireV1(LINE.replace('Fee:0.625 VRSCTEST', 'Fee:0.625 VRSC')), refused('HIRE_LINE', 'Fee'));
});

test('SovGuard is always said, for each side by itself: left out is refused, and is never a yes', () => {
  for (const side of ['sovguardToBuyer', 'sovguardToSeller'] as const) {
    const field = side === 'sovguardToBuyer' ? 'SG-ToBuyer' : 'SG-ToSeller';
    const { [side]: _, ...without } = FACTS;
    assert.throws(() => buildHireV1(without as any), refused('HIRE_VALUE', field));
    for (const other of [true, false, 'yes', 'own', '']) assert.throws(() => buildHireV1({ ...FACTS, [side]: other } as any), refused('HIRE_VALUE', field));
  }
  assert.throws(() => readHireV1(LINE.replace('|SG-ToSeller:-', '')), refused('HIRE_LINE', 'SG-ToSeller'));
  assert.throws(() => readHireV1(LINE.replace('SG-ToSeller:-', 'SG-ToSeller:')), refused('HIRE_LINE', 'SG-ToSeller'));
  assert.throws(() => readHireV1(LINE.replace('SG-ToSeller:-', 'SG-ToSeller:no')), refused('HIRE_LINE', 'SG-ToSeller'));
});

test('the terms of a sale and the bounty are named by their hash, or not at all', () => {
  const sale = buildHireV1({ ...FACTS, saleTermsHash: h64('ab'), bountyHash: h64('cd') });
  assert.ok(sale.includes(`|DataTerms:${h64('ab')}|Bounty:${h64('cd')}|`));
  assert.deepEqual([readHireV1(sale).saleTermsHash, readHireV1(sale).bountyHash], [h64('ab'), h64('cd')]);
  for (const [name, field] of [['saleTermsHash', 'DataTerms'], ['bountyHash', 'Bounty']]) {
    for (const wrong of [undefined, '', '-', h64('AB')]) assert.throws(() => buildHireV1({ ...FACTS, [name]: wrong } as any), refused('HIRE_VALUE', field));
  }
});

test('the words are named by a hash that nobody finds by trying, and any other word gives another one', () => {
  const words = 'Grüße 🌍 | a page';
  const text = Buffer.from(words);
  const part = (b: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
  assert.equal(wordsHash(h64('2b'), words), createHmac('sha256', Buffer.from(h64('2b'), 'hex')).update(Buffer.concat([part(Buffer.from('j41/v1/words')), part(text)])).digest('hex'));
  assert.notEqual(wordsHash(h64('2b'), words), wordsHash(h64('2c'), words));
  assert.notEqual(wordsHash(h64('2b'), words), wordsHash(h64('2b'), `${words} `));
  for (const wrong of ['\ud800', undefined, 7]) assert.throws(() => wordsHash(h64('2b'), wrong as any), refused('HIRE_VALUE', 'Words'));
  assert.throws(() => wordsHash('2b', words), refused('HIRE_VALUE', 'HireNonce'));
});

test('hireRef is the SHA-256 of the whole line, and only of one that can be read', () => {
  assert.equal(hireRef(LINE), createHash('sha256').update(LINE).digest('hex'));
  assert.throws(() => hireRef(LINE.replace('Form:entry', 'Form:never')), refused('HIRE_LINE', 'Form'));
});

const fields = LINE.split('|');
test('each field in its place: none missing, none twice, none unknown, no other order', () => {
  for (let i = 0; i < fields.length; i++) {
    assert.throws(() => readHireV1(fields.filter((_, j) => j !== i).join('|')), refused('HIRE_LINE'), `without ${fields[i]}`);
    assert.throws(() => readHireV1([...fields.slice(0, i + 1), ...fields.slice(i)].join('|')), refused('HIRE_LINE'), `twice ${fields[i]}`);
    if (i + 1 < fields.length) {
      const swapped = [...fields];
      [swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]];
      assert.throws(() => readHireV1(swapped.join('|')), refused('HIRE_LINE'), `swapped ${fields[i]}`);
    }
  }
  assert.throws(() => readHireV1(LINE.replace('|Ts:', '|Note:hello|Ts:')), refused('HIRE_LINE'));
  for (const wrong of [null, undefined, 7, {}, '', 'J41-HIRE', `${LINE}|`, `${LINE}\n`, ` ${LINE}`, LINE + ' '.repeat(HIRE_LINE_MAX), LINE.replace('J41-HIRE', 'J41-JOB')]) {
    assert.throws(() => readHireV1(wrong as any), refused('HIRE_LINE'));
  }
  assert.throws(() => readHireV1(LINE.replace('|v:1|', '|v:2|')), refused('HIRE_LINE_VERSION'));
});

const WRONG: Array<[string, string, string]> = [
  ['From', `From:${BUYER}`, 'From:buyer@'], ['To', `To:${SELLER}`, 'To:'], ['Svc', 'Svc:Code review', 'Svc:Caf%c3%a9'], ['Svc', 'Svc:Code review', 'Svc:%43ode review'], ['Svc', 'Svc:Code review', 'Svc:Café'],
  ['Terms', h64('1a'), h64('1A')], ['HireNonce', h64('2b'), h64('2b').slice(1)], ['Words', h64('3c'), '-'], ['Fee', 'Fee:0.625', 'Fee:.625'], ['PayTo', 'PayTo:RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g', 'PayTo:shop@'],
  ['Ts', 'Ts:1766469600', 'Ts:01766469600'], ['Ts', 'Ts:1766469600', 'Ts:-'], ['sentence on paying', 'upfront', 'afterwards'],
];
for (const [field, from, to] of WRONG) {
  test(`refused, with the name of the field: ${field} ${JSON.stringify(to.slice(0, 40))}`, () => {
    assert.ok(LINE.includes(from));
    assert.throws(() => readHireV1(LINE.replace(from, to)), refused('HIRE_LINE', field));
  });
}

test('the longest line fits the limit', () => {
  const longest = buildHireV1({ ...FACTS, service: '😀'.repeat(100), amount: '9999999999.12345678', fee: '9999999999.12345678', payTo: `zs1${'q'.repeat(75)}`, sovguardToSeller: 'j41', saleTermsHash: h64('a1'), bountyHash: h64('b2'), ts: 999999999999999 });
  assert.ok(longest.length <= HIRE_LINE_MAX, String(longest.length));
  assert.equal(readHireV1(longest).service, '😀'.repeat(100));
});

test('the seller\'s yes, letter for letter and back', () => {
  const accept = { ref: hireRef(LINE), ts: 1766469700 };
  assert.equal(buildHireAcceptV1(accept), `J41-HIRE-ACCEPT|v:1|${accept.ref}|Ts:1766469700`);
  assert.deepEqual(readHireAcceptV1(buildHireAcceptV1(accept)), accept);
  assert.throws(() => buildHireAcceptV1({ ...accept, ref: 'dd0741b528edb50250d486510f76dfcb' }), refused('HIRE_VALUE', 'job'));
  for (const wrong of [LINE, `${buildHireAcceptV1(accept)}|`, buildHireAcceptV1(accept).replace('Ts:', 'Ts:0'), buildHireAcceptV1(accept).replace('J41-HIRE-ACCEPT|v:1', 'J41-ACCEPT|v:2')]) {
    assert.throws(() => readHireAcceptV1(wrong), refused('HIRE_LINE'));
  }
});
