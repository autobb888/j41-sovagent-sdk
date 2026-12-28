/** The signed line of a bounty, `J41-BOUNTY|v:1`, and its award with a sealed order for each winner. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  awardDiffers, bountyHash, bountyWords, buildBountyV1, deriveFromIvk, hireFee, HireTextError, isBountyV1, isTextOfBounty, jobRef, newAward, newBounty, openHirePacket, parseHireLine, readBountyV1, wordsHash,
  type BountyOrders, type BountyWinner, type OrderFacts, type Seller,
} from '../src/index';
import { generateSealKeys } from '../src/crypto/seal-v2/keys';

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
const TODAY = 1_798_459_200; // 28 December 2026: a key of a person has a number from 2026 on
const derive = deriveFromIvk(new Uint8Array(32).fill(7));
const ORDER = { service: 'Logos', payTo: PAY_TO, currency: 'VRSCTEST' } as OrderFacts;
const winner = (n: number, applicant: string) => ({ applicantId: `a-${n}`, applicant, serviceId: `s-${n}`, order: { ...ORDER, seller: applicant } });
const facts = (winners: BountyOrders['winners'], refused: BountyOrders['refused'] = []): BountyOrders => ({ line: POSTED, winners, refused });
const keyOf = (seller: string) => generateSealKeys(new Uint8Array(32).fill(seller.charCodeAt(5)), { fromIAddr: seller, toIAddr: seller, index: 1 });
/** As readSeller gives a winner. */
const sellerOf = (more: Partial<Seller> = {}) => async ({ applicant, order }: BountyWinner): Promise<Seller> => ({
  seller: applicant, service: order.service, form: 'entry', termsHash: h64('77'), amount: '1', fee: '0.05', currency: 'VRSCTEST', payTo: order.payTo, owner: null, readsForm: true, readsMore: true, intakeKey: (await keyOf(applicant)).pub, seen: { epoch: 1 },
  sovguard: 'off', network: 'verustest', readAt: TODAY, ...more,
});
const award = (given: BountyOrders, more: object = {}) => newAward({ from: POSTER, bounty: BOUNTY, facts: given, sellerOf: sellerOf(), derive, sovguardToBuyer: null, now: TODAY, ...more });

test('a sealed order for each winner: it names the bounty, costs what the bounty says, and only the winner can read its words', async () => {
  const { orders, refused: none } = await award(facts([winner(1, ONE), winner(2, TWO)]));
  assert.deepEqual([orders.map(({ applicantId }) => applicantId), none], [['a-1', 'a-2'], []]);
  for (const [i, { ref, body }] of orders.entries()) {
    const line = parseHireLine(body.line);
    assert.deepEqual([line.from, line.to, line.service, line.amount, line.fee, line.ts, line.payTo, line.sovguardToSeller, line.sovguardToBuyer], [POSTER, [ONE, TWO][i], 'Logos', '5', hireFee(5), TODAY, PAY_TO, null, null]);
    assert.deepEqual([awardDiffers(line, POSTED), ref], [null, jobRef(body.line)]);
    assert.ok(!JSON.stringify(body).includes(WORDS));
    assert.equal((await openHirePacket(body, [await keyOf([ONE, TWO][i])])).text, `[Bounty] ${TITLE}\n\n${WORDS}`);
    await assert.rejects(openHirePacket(body, [await keyOf([TWO, ONE][i])]));
  }
  assert.notEqual(parseHireLine(orders[0].body.line).hireNonce, parseHireLine(orders[1].body.line).hireNonce);
  assert.equal(parseHireLine((await award(facts([winner(1, ONE)]), { sovguardToBuyer: 'j41' })).orders[0].body.line).sovguardToBuyer, 'j41');
});

test('whoever can\'t be hired sealed is named with the reason, and the others are awarded', async () => {
  const cases: Array<[Partial<Seller>, string]> = [[{ readsMore: false }, 'SELLER_NO_BOUNTY'], [{ amount: '6' }, 'SELLER_PRICE'], [{ sovguard: 'j41' }, 'SELLER_SOVGUARD'], [{ readAt: TODAY - 3600 }, 'SELLER_UNREAD']];
  for (const [more, code] of cases) {
    const is = await award(facts([winner(1, ONE), winner(2, TWO)]), { sellerOf: (one: BountyWinner) => sellerOf(one.applicant === TWO ? more : {})(one) });
    assert.deepEqual([is.orders.map((o) => o.applicantId), is.refused.map((r) => [r.applicantId, r.applicant, r.code])], [['a-1'], [['a-2', TWO, code]]]);
    assert.match(is.refused[0].message, /^[A-Z].*\.$/);
  }
  await assert.rejects(award(facts([winner(1, ONE)]), { sellerOf: async () => { throw new Error('no connection'); } }), /no connection/, 'an outage says nothing about a winner');
});

test('nothing is made when what Junction41 says isn\'t what the poster signed', async () => {
  const no = (what: string, bounty: object, given: BountyOrders = facts([winner(1, ONE)]), code = 'BOUNTY_DIFFERS') => assert.rejects(award(given, { bounty: { ...BOUNTY, ...bounty } }), { code }, what);
  for (const [what, bounty] of [
    ['another title', { title: 'A house' }], ['other words', { description: 'Send me money.' }], ['another price', { amount: 50 }], ['another currency', { currency: 'VRSC' }], ['more winners', { max_claimants: 30 }],
    ['the line of somebody else', { line: buildBountyV1({ ...readBountyV1(POSTED), from: ONE }) }],
  ] as const) {
    const line = 'line' in bounty ? bounty.line : POSTED;
    await no(what, bounty, { ...facts([winner(1, ONE)]), line });
    await no(`${what}, and nobody to hire`, bounty, { ...facts([]), line });
  }
  await no('two answers that don\'t agree', {}, { ...facts([winner(1, ONE)]), line: null });
  await no('more than the bounty has room for', { applications: [...BOUNTY.applications, { id: 'a-4', applicant_verus_id: POSTER }] }, facts([winner(1, ONE), winner(2, TWO), winner(3, THREE), winner(4, POSTER)]));
  await no('the application of somebody else', {}, facts([winner(1, TWO)]));
  await no('no signed line', { line: null }, { ...facts([winner(1, ONE)]), line: null }, 'BOUNTY_HAS_NO_LINE');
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
