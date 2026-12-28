/** The signed line of a bounty, `J41-BOUNTY|v:1`, and its award with one order for each winner. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  awardDiffers, bountyHash, bountyWords, buildBountyAwardMessage, buildBountyV1, hireFee, HireTextError, isBountyV1, isTextOfBounty, listingTermsHash, newAward, newBounty, readBountyV1, readHireV1, wordsHash,
  type BountyOrders, type OrderFacts,
} from '../src/index';

const POSTER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const [ONE, TWO, THREE] = ['iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW', 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg', 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z'];
const PAY_TO = 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3';
const NOW = 1766469600;
const h64 = (two: string) => two.repeat(32);
const refused = (code: string, field?: string) => (e: unknown) => {
  assert.ok(e instanceof HireTextError, String(e));
  assert.deepEqual([e.code, e.field], [code, field ?? e.field]);
  return true;
};

const FACTS = { from: POSTER, nonce: h64('2b'), titleHash: h64('1a'), wordsHash: h64('3c'), amount: '12.50', currency: 'VRSCTEST', winners: 3, endsAt: NOW + 86400, ts: NOW };
const LINE = `J41-BOUNTY|v:1|From:${POSTER}|Nonce:${h64('2b')}|Title:${h64('1a')}|Words:${h64('3c')}|Amt:12.5 VRSCTEST|Winners:3|End:${NOW + 86400}|Ts:${NOW}`;

test('the line, letter for letter, and back', () => {
  assert.equal(buildBountyV1(FACTS), LINE);
  assert.deepEqual(readBountyV1(LINE), { ...FACTS, amount: '12.5' });
  assert.equal(readBountyV1(buildBountyV1({ ...FACTS, endsAt: null })).endsAt, null);
  assert.match(buildBountyV1({ ...FACTS, endsAt: null }), /\|End:-\|Ts:/);
  assert.equal(bountyHash(LINE), createHash('sha256').update(LINE).digest('hex'));
});

test('what isn\'t as it has to be is neither written nor read', () => {
  for (const [more, field] of [
    [{ from: 'poster@' }, 'From'], [{ nonce: 'x' }, 'Nonce'], [{ titleHash: null }, 'Title'], [{ wordsHash: '' }, 'Words'], [{ amount: 0.123456789 }, 'Amt'], [{ amount: 0 }, 'Amt'], [{ amount: '0.000' }, 'Amt'],
    [{ currency: 'USD' }, 'Amt'], [{ winners: 0 }, 'Winners'], [{ winners: 101 }, 'Winners'], [{ winners: 1.5 }, 'Winners'], [{ endsAt: 1.5 }, 'End'], [{ endsAt: undefined }, 'End'], [{ endsAt: NOW }, 'End'], [{ ts: -1 }, 'Ts'],
  ] as const) assert.throws(() => buildBountyV1({ ...FACTS, ...more } as any), refused('HIRE_VALUE', field), field);
  for (const [text, field] of [
    [LINE.replace('Winners:3', 'Winners:03'), 'Winners'], [LINE.replace('12.5 ', '12.50 '), 'Amt'], [`${LINE}|`, 'fields'], [LINE.replace('|Title:', '|title:'), 'Title'], [LINE.replace('J41-BOUNTY', 'J41-BOUNTIES'), 'kind of text'],
  ] as const) assert.throws(() => readBountyV1(text), refused('HIRE_LINE', field), text);
  assert.throws(() => readBountyV1(LINE.replace('v:1', 'v:2')), refused('HIRE_LINE_VERSION'));
  assert.deepEqual([isBountyV1(LINE), isBountyV1('J41-BOUNTY|Post:v:1|Amount:1.0000|'), isBountyV1(null)], [true, false, false]);
  assert.equal(isBountyV1(LINE.replace('v:1', 'v:2')), true); // of a version that isn't known yet: said by the reader
});

test('the title and the words are named as in a new order, with the number of the line as the key', () => {
  const words = 'A logo | round 🌍\nblue';
  const { line, hash } = newBounty({ from: POSTER, title: 'A logo', words, amount: 5, currency: 'VRSCTEST', winners: 1, endsAt: null, now: NOW });
  const read = readBountyV1(line);
  const lp = (b: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
  const by = (text: string) => createHmac('sha256', Buffer.from(read.nonce, 'hex')).update(Buffer.concat([lp(Buffer.from('j41/v1/words')), lp(Buffer.from(text))])).digest('hex');
  assert.deepEqual([read.titleHash, read.wordsHash, hash], [by('A logo'), by(words), bountyHash(line)]);
  assert.notEqual(readBountyV1(newBounty({ from: POSTER, title: 'A logo', words, amount: 5, currency: 'VRSCTEST', winners: 1, endsAt: null, now: NOW }).line).nonce, read.nonce);
  assert.equal(isTextOfBounty(read, 'A logo', words), true);
  assert.equal(isTextOfBounty(read, 'A logo ', words), false);
  assert.equal(isTextOfBounty(read, 'A logo', `${words}.`), false);
  for (const [title, text] of [[' A logo', words], ['A logo', `${words}\n`], ['', words], ['A logo', '']]) {
    assert.throws(() => newBounty({ from: POSTER, title, words: text, amount: 5, currency: 'VRSCTEST', winners: 1, endsAt: null, now: NOW }), { code: 'BOUNTY_TEXT' });
  }
});

// ── The award ────────────────────────────────────────────────────────────────

const TITLE = 'A logo';
const WORDS = 'Round and blue.';
const { line: POSTED } = newBounty({ from: POSTER, title: TITLE, words: WORDS, amount: 5, currency: 'VRSCTEST', winners: 3, endsAt: null, now: NOW - 9000 });
const BOUNTY = { id: '3f2b1c44-5d6e-4f70-8a9b-0c1d2e3f4a5b', poster_verus_id: POSTER, title: TITLE, description: WORDS, amount: 5, currency: 'VRSCTEST', max_claimants: 3, line: POSTED as string | null, applications: [ONE, TWO, THREE].map((applicant_verus_id, i) => ({ id: `a-${i + 1}`, applicant_verus_id })) };
const entry = (name: string) => ({ name, price: 1, currency: 'VRSCTEST' });
const factsOf = (seller: string, more: Partial<OrderFacts> = {}): OrderFacts => ({
  seller, service: 'Logos', form: 'entry', termsHash: listingTermsHash(entry('Logos')), value: JSON.stringify(entry('Logos')), payTo: PAY_TO, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1'], ...more,
});
const winner = (n: number, applicant: string, more: Partial<OrderFacts> = {}) => ({ applicantId: `a-${n}`, applicant, serviceId: `s-${n}`, order: factsOf(applicant, more) });
const facts = (winners: BountyOrders['winners'], refused: BountyOrders['refused'] = []): BountyOrders => ({ line: POSTED, winners, refused });

test('one order for each winner, and each names the bounty, the price of it and all that stands in its text', () => {
  const award = newAward({ from: POSTER, bounty: BOUNTY, facts: facts([winner(1, ONE), winner(2, TWO, { sovguardToSeller: 'j41', payTo: TWO })]), sovguardToBuyer: null, now: NOW });
  assert.equal(award.before, null);
  assert.deepEqual(award.orders.map(({ applicantId }) => applicantId), ['a-1', 'a-2']);
  assert.equal(award.words, `[Bounty] ${TITLE}\n\n${WORDS}`);
  assert.equal(award.words, bountyWords(TITLE, WORDS));
  const [one, two] = award.orders.map(({ line }) => readHireV1(line));
  assert.deepEqual([one.from, one.to, one.service, one.amount, one.fee, one.bountyHash, one.ts, one.payTo], [POSTER, ONE, 'Logos', '5', hireFee(5), bountyHash(POSTED), NOW, PAY_TO]);
  assert.deepEqual([two.to, two.payTo, two.sovguardToSeller, two.sovguardToBuyer, two.saleTermsHash], [TWO, TWO, 'j41', null, null]);
  assert.equal(one.wordsHash, wordsHash(one.hireNonce, award.words));
  assert.notEqual(one.hireNonce, two.hireNonce);
});

test('a winner whose program doesn\'t read the order is named in the text of before, for them alone', () => {
  const award = newAward({ from: POSTER, bounty: BOUNTY, facts: facts([winner(1, ONE), winner(2, TWO, { reads: [] }), winner(3, THREE, { reads: ['steps-1'] })]), sovguardToBuyer: null, now: NOW });
  assert.deepEqual(award.orders.map(({ applicantId }) => applicantId), ['a-1']);
  assert.deepEqual(award.before, {
    applicantIds: ['a-2', 'a-3'], timestamp: NOW, message: buildBountyAwardMessage(BOUNTY.id, [THREE, TWO], NOW),
    listings: [2, 3].map((n) => ({ applicantId: `a-${n}`, serviceId: `s-${n}`, termsHash: listingTermsHash(entry('Logos')) })),
  });
});

test('a bounty that was posted in the form of before is awarded in it', () => {
  const award = newAward({ from: POSTER, bounty: { ...BOUNTY, line: null }, facts: { ...facts([winner(1, ONE)]), line: null }, sovguardToBuyer: null, now: NOW });
  assert.deepEqual([award.orders, award.before?.applicantIds], [[], ['a-1']]);
});

test('nothing is made when what Junction41 says isn\'t what the poster signed', () => {
  const make = (bounty: object, given: BountyOrders = facts([winner(1, ONE)]), from = POSTER) => () => newAward({ from, bounty: { ...BOUNTY, ...bounty }, facts: given, sovguardToBuyer: null, now: NOW });
  for (const [what, bounty] of [
    ['another title', { title: 'A house' }], ['other words', { description: 'Send me money.' }], ['another price', { amount: 50 }], ['another currency', { currency: 'VRSC' }], ['more winners', { max_claimants: 30 }],
    ['the line of somebody else', { line: buildBountyV1({ ...readBountyV1(POSTED), from: ONE }) }],
  ] as const) assert.throws(make(bounty), { code: 'BOUNTY_DIFFERS' }, what);
  assert.throws(make({}, { ...facts([winner(1, ONE)]), line: null }), { code: 'BOUNTY_DIFFERS' }, 'two answers that don\'t agree');
  assert.throws(make({}, facts([winner(1, ONE), winner(2, TWO), winner(3, THREE), winner(4, POSTER)])), { code: 'BOUNTY_DIFFERS' }, 'more than the bounty has room for');
  assert.throws(make({}, facts([winner(1, TWO)])), { code: 'BOUNTY_DIFFERS' }, 'the application of somebody else');
  assert.throws(make({}, facts([{ ...winner(1, ONE), order: factsOf(TWO) }])), { code: 'ORDER_FACTS_WRONG' }, 'another seller\'s listing');
  assert.throws(make({}, facts([winner(1, ONE, { termsHash: h64('00') })])), { code: 'ORDER_FACTS_WRONG' }, 'the hash of another text');
  assert.throws(make({}, facts([])), { code: 'NO_WINNER' });
});

test('what of an order isn\'t as its bounty says, for a readable and a sealed one', () => {
  const line = buildBountyV1(FACTS);
  const order = { from: FACTS.from, amount: readBountyV1(line).amount, currency: FACTS.currency, bountyHash: bountyHash(line) };
  assert.equal(awardDiffers(order, line), null);
  assert.equal(awardDiffers({ ...order, bountyHash: null }, line), 'Bounty');
  assert.equal(awardDiffers({ ...order, bountyHash: undefined }, line), 'Bounty', 'a line that knows no bounty');
  assert.equal(awardDiffers({ ...order, bountyHash: 'ab'.repeat(32) }, line), 'Bounty');
  assert.equal(awardDiffers({ ...order, from: ONE }, line), 'From');
  assert.equal(awardDiffers({ ...order, amount: '1' }, line), 'Amt');
  assert.equal(awardDiffers({ ...order, currency: 'VRSC' }, line), 'Amt');
  assert.throws(() => awardDiffers(order, `${line} `));
});
