/** The signed lines of a sealed hire: written, read, and refused if anything in them isn't as it has to be. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  hireAmount, buildAccept, buildDeliver, buildDispute, buildHireLine, buildKeysLost, HIRE_LINE_MAX, jobRef, parseAccept, parseDeliver, parseDispute, parseHireLine, parseKeysLost,
} from '../../src/sealed-hire/format/index';
import { buildJobRequestMessage } from '../../src/signing/job-request';
import { BUYER, SELLER, h64, refused } from './helper';

const FACTS = {
  from: BUYER, to: SELLER, service: 'Code review', termsHash: h64('1a'), hireNonce: h64('2b'), descCommit: h64('3c'), packetHash: h64('4d'),
  amount: 12.5, fee: '0.62500', currency: 'VRSCTEST', payment: 'prepay' as const, payTo: 'RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g',
  sovguardToBuyer: 'j41' as const, sovguardToSeller: null, buyerSigKeyHash: h64('5e'), buyerJobKeyId: h64('6f'), wrapHash: h64('70'),
  deadline: null, ts: 1766469600,
};
const LINE = `J41-JOB|v:2|From:${BUYER}|To:${SELLER}|Svc:Code review|Terms:${h64('1a')}|HireNonce:${h64('2b')}|DescCommit:${h64('3c')}`
  + `|Packet:${h64('4d')}|Amt:12.5 VRSCTEST|Fee:0.625 VRSCTEST|Pay:prepay|PayTo:RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g|SG-ToBuyer:j41|SG-ToSeller:-`
  + `|JobSig:${h64('5e')}|BuyerJobKey:${h64('6f')}|Wrap:${h64('70')}|Data:Retain:none,Train:no,3rdParty:no,DelAttest:yes|Deadline:-|Ts:1766469600`
  + '|I request this job and agree to pay upfront before work begins.';

test('the line of a hire, letter for letter', () => {
  assert.equal(buildHireLine(FACTS), LINE);
});

test('a line that is read says what was put in, with amounts as text', () => {
  assert.deepEqual(parseHireLine(LINE), {
    ...FACTS, amount: '12.5', fee: '0.625',
    dataTerms: { retention: 'none', allowTraining: false, allowThirdParty: false, requireDeletionAttestation: true },
  });
  const other = {
    ...FACTS, payment: 'split' as const, deadline: 1766556000, sovguardToBuyer: null, sovguardToSeller: 'j41' as const,
    dataTerms: { retention: '30-days' as const, allowTraining: true, allowThirdParty: true, requireDeletionAttestation: false }, amount: '0', fee: '0',
  };
  const text = buildHireLine(other);
  assert.match(text, /\|Data:Retain:30-days,Train:yes,3rdParty:yes,DelAttest:no\|Deadline:1766556000\|/);
  assert.deepEqual(parseHireLine(text), other);
});

test('the sentence on paying is the one of today', () => {
  for (const payment of ['prepay', 'postpay', 'split'] as const) {
    const today = buildJobRequestMessage({ sellerVerusId: SELLER, description: 'x', amount: 1, currency: 'VRSCTEST', timestamp: 1, paymentTerms: payment });
    assert.equal(buildHireLine({ ...FACTS, payment }).split('|').at(-1), today.split('|').at(-1));
  }
});

test('a listing of any name can be hired, and the line stays plain letters', () => {
  for (const service of ['Café | 100% «echt»', '日本語の翻訳', 'a%7Cb', ' two  spaces ', '😀'.repeat(100)]) {
    const text = buildHireLine({ ...FACTS, service });
    assert.match(text, /^[\x20-\x7e]+$/);
    assert.equal(text.split('|').length, 22);
    assert.equal(parseHireLine(text).service, service);
  }
  assert.ok(buildHireLine({ ...FACTS, service: 'Café' }).includes('|Svc:Caf%C3%A9|'));
});

test('the longest line fits the limit, and one of usual length fits a QR code of the wallet', () => {
  const longest = buildHireLine({
    ...FACTS, service: '😀'.repeat(100), amount: '9999999999.12345678', fee: '9999999999.12345678', currency: 'X'.repeat(20), payment: 'split',
    payTo: `zs1${'q'.repeat(75)}`, sovguardToSeller: 'j41', deadline: 999999999999999, ts: 999999999999999, dataTerms: { retention: 'job-duration' },
  });
  assert.ok(longest.length <= HIRE_LINE_MAX, String(longest.length));
  assert.equal(parseHireLine(longest).amount, '9999999999.12345678');
  assert.ok(LINE.length < 1000, String(LINE.length));
});

test('jobRef is the hash of the line under its own mark', () => {
  assert.equal(jobRef(LINE), createHash('sha256').update('j41/v2/job-ref').update(LINE).digest('hex'));
  assert.notEqual(jobRef(LINE), createHash('sha256').update(LINE).digest('hex'));
  assert.throws(() => jobRef(LINE.replace('Pay:prepay', 'Pay:never')), refused('HIRE_LINE', 'Pay'));
});

const fields = LINE.split('|');
test('each field in its place: none missing, none twice, none unknown, no other order', () => {
  for (let i = 0; i < fields.length; i++) {
    assert.throws(() => parseHireLine(fields.filter((_, j) => j !== i).join('|')), refused('HIRE_LINE'), `without ${fields[i]}`);
    assert.throws(() => parseHireLine([...fields.slice(0, i + 1), ...fields.slice(i)].join('|')), refused('HIRE_LINE'), `twice ${fields[i]}`);
    if (i + 1 < fields.length) {
      const swapped = [...fields];
      [swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]];
      assert.throws(() => parseHireLine(swapped.join('|')), refused('HIRE_LINE'), `swapped ${fields[i]}`);
    }
  }
  assert.throws(() => parseHireLine(LINE.replace('|Ts:', '|Note:hello|Ts:')), refused('HIRE_LINE'));
  for (const wrong of [null, undefined, 7, {}, '', 'J41-JOB', `${LINE}|`, `${LINE}\n`, ` ${LINE}`, LINE + ' '.repeat(HIRE_LINE_MAX)]) {
    assert.throws(() => parseHireLine(wrong as any), refused('HIRE_LINE'));
  }
});

test('the line of a readable hire is told apart, and so is another version', () => {
  const readable = buildJobRequestMessage({ sellerVerusId: SELLER, description: 'x', amount: 1, currency: 'VRSCTEST', timestamp: 1 });
  assert.throws(() => parseHireLine(readable), refused('HIRE_LINE_READABLE'));
  assert.throws(() => parseHireLine(LINE.replace('|v:2|', '|v:5|')), refused('HIRE_LINE_VERSION'));
});

const NEW = { ...FACTS, form: 'entry' as const };
const LINE3 = LINE.replace('|v:2|', '|v:3|').replace('|Svc:Code review|Terms:', '|Svc:Code review|Form:entry|Terms:');
test('v:3 says what its terms are made of, in the same three fields as J41-HIRE; the rest is as in v:2', () => {
  assert.equal(buildHireLine(NEW), LINE3);
  assert.deepEqual(parseHireLine(LINE3), { ...parseHireLine(LINE), form: 'entry' });
  assert.equal('form' in parseHireLine(LINE), false);
  const offer = { ...NEW, form: 'offer' as const, service: 'code-review' };
  assert.equal(buildHireLine(offer), LINE3.replace('Svc:Code review|Form:entry', 'Svc:code-review|Form:offer'));
  assert.deepEqual([parseHireLine(buildHireLine(offer)).form, parseHireLine(buildHireLine(offer)).service], ['offer', 'code-review']);
  const none = { ...NEW, form: 'none' as const, termsHash: null };
  assert.equal(parseHireLine(buildHireLine(none)).termsHash, null);
  assert.equal(jobRef(LINE3), createHash('sha256').update('j41/v2/job-ref').update(LINE3).digest('hex'));
});

test('in v:3 only an order for something that is on no chain has no terms, an offer is named by its id, and the coin by its name', () => {
  assert.throws(() => buildHireLine({ ...NEW, termsHash: null }), refused('HIRE_VALUE', 'Terms'));
  assert.throws(() => buildHireLine({ ...NEW, form: 'none' }), refused('HIRE_VALUE', 'Terms'));
  assert.throws(() => buildHireLine({ ...NEW, form: 'offer' }), refused('HIRE_VALUE', 'Svc'));
  for (const currency of ['iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', 'BTC', 'VRSCTEST@']) assert.throws(() => buildHireLine({ ...NEW, currency }), refused('HIRE_VALUE', 'Amt'));
  assert.throws(() => buildHireLine({ ...FACTS, termsHash: null }), refused('HIRE_VALUE', 'Terms'));
  assert.throws(() => parseHireLine(LINE3.replace(h64('1a'), '-')), refused('HIRE_LINE', 'Terms'));
  assert.throws(() => parseHireLine(LINE3.replace('Form:entry', 'Form:other')), refused('HIRE_LINE', 'Form'));
  assert.throws(() => parseHireLine(LINE3.replace('|v:3|', '|v:2|')), refused('HIRE_LINE'));
  assert.throws(() => parseHireLine(LINE.replace('|v:2|', '|v:3|')), refused('HIRE_LINE'));
  const parts = LINE3.split('|');
  for (let i = 0; i < parts.length; i++) assert.throws(() => parseHireLine(parts.filter((_, j) => j !== i).join('|')), refused('HIRE_LINE'), `without ${parts[i]}`);
});

const LINE4 = LINE3.replace('|v:3|', '|v:4|').replace('|Deadline:', `|Bounty:${h64('b0')}|Ask:-|Helpers:no|Deadline:`);
test('v:4 also says which bounty the hire is the award of, and has a place for a question and for helpers; the rest is as in v:3', () => {
  assert.equal(buildHireLine({ ...NEW, bountyHash: h64('b0') }), LINE4);
  assert.deepEqual(parseHireLine(LINE4), { ...parseHireLine(LINE3), bountyHash: h64('b0'), askHash: null, helpers: false });
  // One of the three is enough.
  assert.equal(buildHireLine({ ...NEW, askHash: h64('a5') }), LINE4.replace(`Bounty:${h64('b0')}|Ask:-`, `Bounty:-|Ask:${h64('a5')}`));
  assert.equal(buildHireLine({ ...NEW, helpers: true }), LINE4.replace(h64('b0'), '-').replace('Helpers:no', 'Helpers:yes'));
  for (const line of [LINE4, LINE4.replace('Helpers:no', 'Helpers:yes'), LINE4.replace(h64('b0'), '-').replace('Helpers:no', 'Helpers:yes'), LINE4.replace(`Bounty:${h64('b0')}|Ask:-`, `Bounty:-|Ask:${h64('a5')}`)]) assert.equal(buildHireLine(parseHireLine(line)), line);
  assert.equal(jobRef(LINE4), createHash('sha256').update('j41/v2/job-ref').update(LINE4).digest('hex'));
  const longest = buildHireLine({ ...NEW, service: '😀'.repeat(100), amount: '9999999999.12345678', fee: '9999999999.12345678', payment: 'split', payTo: `zs1${'q'.repeat(75)}`, sovguardToSeller: 'j41', deadline: 999999999999999, ts: 999999999999999,
    dataTerms: { retention: 'job-duration' }, bountyHash: h64('b0'), askHash: h64('a5'), helpers: true });
  assert.equal(parseHireLine(longest).helpers, true);
});

test('an order that says none of the three has one way to be written: it is no v:4', () => {
  const none = LINE4.replace(h64('b0'), '-');
  assert.match(none, /\|Bounty:-\|Ask:-\|Helpers:no\|/);
  assert.throws(() => parseHireLine(none), refused('HIRE_LINE', 'Bounty'));
  assert.throws(() => jobRef(none), refused('HIRE_LINE', 'Bounty'));
  for (const more of [{ bountyHash: null }, { askHash: null }, { helpers: false }, { bountyHash: null, askHash: null, helpers: false }]) {
    assert.equal(buildHireLine({ ...NEW, ...more }), LINE3, JSON.stringify(more));
    assert.equal(buildHireLine({ ...FACTS, ...more }), LINE, JSON.stringify(more));
  }
});

test('v:2 and v:3 keep every byte and say nothing of the three', () => {
  for (const [line, facts] of [[LINE, FACTS], [LINE3, NEW]] as const) {
    assert.equal(buildHireLine(facts), line);
    assert.equal(buildHireLine({ ...facts, bountyHash: undefined, askHash: undefined, helpers: undefined }), line);
    for (const name of ['bountyHash', 'askHash', 'helpers']) assert.equal(name in parseHireLine(line), false, name);
  }
});

test('in v:4 each of the three is there, in its place and its form', () => {
  assert.throws(() => buildHireLine({ ...FACTS, bountyHash: h64('b0') }), refused('HIRE_VALUE', 'Form'), 'it needs what v:3 needs');
  assert.throws(() => buildHireLine({ ...NEW, bountyHash: 'b0' }), refused('HIRE_VALUE', 'Bounty'));
  assert.throws(() => buildHireLine({ ...NEW, askHash: '' }), refused('HIRE_VALUE', 'Ask'));
  for (const helpers of [null, 1, 'yes']) assert.throws(() => buildHireLine({ ...NEW, helpers: helpers as any }), refused('HIRE_VALUE', 'Helpers'));
  for (const [from, to, field] of [[h64('b0'), h64('B0'), 'Bounty'], [h64('b0'), '', 'Bounty'], ['Ask:-', 'Ask:', 'Ask'], ['Helpers:no', 'Helpers:No', 'Helpers'], ['Helpers:no', 'Helpers:-', 'Helpers'], ['Ask:-|Helpers:no', 'Helpers:no|Ask:-', 'Ask']]) {
    assert.throws(() => parseHireLine(LINE4.replace(from, to)), refused('HIRE_LINE', field), to);
  }
  assert.throws(() => parseHireLine(LINE4.replace('|v:4|', '|v:3|')), refused('HIRE_LINE'));
  assert.throws(() => parseHireLine(LINE3.replace('|v:3|', '|v:4|')), refused('HIRE_LINE'));
  const parts = LINE4.split('|');
  for (let i = 0; i < parts.length; i++) assert.throws(() => parseHireLine(parts.filter((_, j) => j !== i).join('|')), refused('HIRE_LINE'), `without ${parts[i]}`);
});

const WRONG: Array<[string, string, string]> = [
  ['From', `From:${BUYER}`, 'From:buyer@'], ['To', `To:${SELLER}`, 'To:'], ['Svc', 'Svc:Code review', 'Svc:'], ['Svc', 'Svc:Code review', 'Svc:Caf%c3%a9'],
  ['Svc', 'Svc:Code review', 'Svc:%43ode review'], ['Svc', 'Svc:Code review', 'Svc:%FF'], ['Svc', 'Svc:Code review', 'Svc:Café'], ['Svc', 'Svc:Code review', `Svc:${'x'.repeat(101)}`],
  ['Terms', h64('1a'), h64('1A')], ['HireNonce', h64('2b'), h64('2b').slice(1)], ['DescCommit', h64('3c'), `${h64('3c')}0`], ['Packet', h64('4d'), 'x'],
  ['Amt', 'Amt:12.5 ', 'Amt:12.50 '], ['Amt', 'Amt:12.5 ', 'Amt:-1 '], ['Amt', 'Amt:12.5 ', 'Amt:1e3 '], ['Amt', 'Amt:12.5 ', 'Amt:012.5 '], ['Amt', 'Amt:12.5 ', 'Amt:0.123456789 '],
  ['Amt', 'Amt:12.5 VRSCTEST', 'Amt:12.5'], ['Amt', 'Amt:12.5 VRSCTEST', 'Amt:12.5  VRSCTEST'], ['Amt', 'Amt:12.5 VRSCTEST', `Amt:12.5 ${'V'.repeat(21)}`],
  ['Fee', 'Fee:0.625 VRSCTEST', 'Fee:0.625 VRSC'], ['Fee', 'Fee:0.625', 'Fee:.625'], ['Pay', 'Pay:prepay', 'Pay:later'],
  ['PayTo', 'PayTo:RPqgX', 'PayTo:R PqgX'], ['PayTo', 'PayTo:RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g', 'PayTo:shop@'],
  ['SG-ToBuyer', 'SG-ToBuyer:j41', 'SG-ToBuyer:own'], ['SG-ToBuyer', 'SG-ToBuyer:j41', 'SG-ToBuyer:J41'], ['SG-ToSeller', 'SG-ToSeller:-', 'SG-ToSeller:off'], ['SG-ToSeller', 'SG-ToSeller:-', 'SG-ToSeller:own'],
  ['JobSig', h64('5e'), '-'], ['BuyerJobKey', h64('6f'), '-'], ['Wrap', h64('70'), '-'],
  ['Data', 'Retain:none', 'Retain:ever'], ['Data', 'Train:no,3rdParty:no', '3rdParty:no,Train:no'], ['Data', ',DelAttest:yes', ''], ['Data', 'DelAttest:yes', 'DelAttest:yes,Sell:no'],
  ['Deadline', 'Deadline:-', 'Deadline:None'], ['Deadline', 'Deadline:-', 'Deadline:0'], ['Ts', 'Ts:1766469600', 'Ts:01766469600'], ['Ts', 'Ts:1766469600', 'Ts:1766469600.5'],
  ['sentence on paying', 'upfront', 'afterwards'], ['sentence on paying', 'before work begins.', 'before work begins'],
];
for (const [field, from, to] of WRONG) {
  test(`refused, with the name of the field: ${field} ${JSON.stringify(to.slice(0, 40))}`, () => {
    assert.ok(LINE.includes(from));
    assert.throws(() => parseHireLine(LINE.replace(from, to)), refused('HIRE_LINE', field));
  });
}

test('what a line can\'t hold is not built', () => {
  const wrong: Array<[object, string]> = [
    [{ from: 'x' }, 'From'], [{ service: '' }, 'Svc'], [{ service: 'x'.repeat(101) }, 'Svc'], [{ service: '\ud800' }, 'Svc'], [{ amount: NaN }, 'Amt'], [{ amount: '1.' }, 'Amt'], [{ amount: 1e10 }, 'Amt'],
    [{ fee: undefined }, 'Fee'], [{ currency: 'V|X' }, 'Amt'], [{ payment: 'toString' }, 'Pay'], [{ payTo: 'x|y' }, 'PayTo'], [{ sovguardToBuyer: true }, 'SG-ToBuyer'], [{ sovguardToBuyer: undefined }, 'SG-ToBuyer'], [{ sovguardToSeller: 'own' }, 'SG-ToSeller'], [{ sovguardToSeller: 'off' }, 'SG-ToSeller'], [{ dataTerms: { retention: 'x' } }, 'Data'],
    [{ dataTerms: { allowTraining: 'no' } }, 'Data'], [{ deadline: 'tomorrow' }, 'Deadline'], [{ ts: 1.5 }, 'Ts'], [{ wrapHash: undefined }, 'Wrap'],
  ];
  for (const [part, field] of wrong) assert.throws(() => buildHireLine({ ...FACTS, ...part } as any), refused('HIRE_VALUE', field), JSON.stringify(part));
});

const REF = h64('ab');
test('accept, delivery, dispute and lost keys, letter for letter and back', () => {
  const accept = { ref: REF, sellerSigKeyHash: h64('c1'), swrapHash: h64('d2'), ts: 1766469700 };
  assert.equal(buildAccept(accept), `J41-ACCEPT|v:2|${REF}|SellerJobSig:${h64('c1')}|SWrap:${h64('d2')}|Ts:1766469700`);
  assert.deepEqual(parseAccept(buildAccept(accept)), accept);
  const deliver = { ref: REF, delivery: h64('e3'), ts: 1766469800 };
  assert.equal(buildDeliver(deliver), `J41-DELIVER|v:2|${REF}|Delivery:${h64('e3')}|Ts:1766469800`);
  assert.deepEqual(parseDeliver(buildDeliver(deliver)), deliver);
  const dispute = { ref: REF, reason: h64('f4'), ts: 1766469900 };
  assert.equal(buildDispute(dispute), `J41-DISPUTE|v:2|${REF}|Reason:${h64('f4')}|Ts:1766469900`);
  assert.deepEqual(parseDispute(buildDispute(dispute)), dispute);
  assert.equal(buildDispute({ ...dispute, reason: null }), `J41-DISPUTE|v:2|${REF}|Reason:-|Ts:1766469900`);
  assert.equal(parseDispute(buildDispute({ ...dispute, reason: null })).reason, null);
  assert.equal(buildKeysLost({ ref: REF, ts: 1766470000 }), `J41-KEYS-LOST|v:2|${REF}|Ts:1766470000`);
  assert.deepEqual(parseKeysLost(buildKeysLost({ ref: REF, ts: 1766470000 })), { ref: REF, ts: 1766470000 });
});

test('a reason in words, one line for another, and any other form are refused', () => {
  assert.throws(() => buildDispute({ ref: REF, reason: 'it is broken', ts: 1 }), refused('HIRE_VALUE', 'Reason', ['it is broken']));
  assert.throws(() => parseDispute(`J41-DISPUTE|v:2|${REF}|Reason:it is broken|Ts:1`), refused('HIRE_LINE', 'Reason', ['it is broken']));
  const lines = [buildAccept({ ref: REF, sellerSigKeyHash: h64('1'), swrapHash: h64('2'), ts: 1 }), buildDeliver({ ref: REF, delivery: h64('3'), ts: 1 }), buildDispute({ ref: REF, reason: null, ts: 1 }), buildKeysLost({ ref: REF, ts: 1 })];
  const readers = [parseAccept, parseDeliver, parseDispute, parseKeysLost];
  lines.forEach((line, i) => readers.forEach((read, j) => {
    if (i === j) read(line);
    else assert.throws(() => read(line), refused('HIRE_LINE'));
    assert.throws(() => read(`${lines[j]}|`), refused('HIRE_LINE'));
    assert.throws(() => read(lines[j].replace('v:2', 'v:1')), refused('HIRE_LINE_VERSION'));
    assert.throws(() => read(lines[j].replace(REF, REF.slice(2))), refused('HIRE_LINE', 'job'));
    assert.throws(() => read(lines[j].replace('Ts:1', 'Ts:x')), refused('HIRE_LINE', 'Ts'));
  }));
});

test('a text that is longer than any line is put away before it is looked at', () => {
  // The value of the third field wouldn't be taken either: that the kind is named shows that it wasn't read.
  assert.throws(() => parseHireLine(LINE.replace('Svc:', `Svc:${'x'.repeat(HIRE_LINE_MAX)}`)), refused('HIRE_LINE', 'kind of text'));
});

test('an amount is written as it was given, or refused: never rounded', () => {
  for (const [given, written] of [[12.5, '12.5'], ['0.62500', '0.625'], [0, '0'], [1e-8, '0.00000001'], [0.1, '0.1'], [1234567.12345678, '1234567.12345678'], ['0009.10', '9.1'], [100, '100']] as const) assert.equal(hireAmount(given), written);
  for (const given of [0.000000001, 1.123456789, 0.1 + 0.2, '0.123456789', '1e3', -1, NaN, Infinity, 1e10, '', ' 1', undefined]) assert.throws(() => hireAmount(given as any), refused('HIRE_VALUE', 'amount'), String(given));
  assert.throws(() => buildHireLine({ ...FACTS, fee: 0.000000001 }), refused('HIRE_VALUE', 'Fee'));
  assert.throws(() => buildHireLine({ ...FACTS, amount: 1.123456789 }), refused('HIRE_VALUE', 'Amt'));
});
