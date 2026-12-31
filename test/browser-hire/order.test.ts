/** Before anything is ordered: the seller's key, listing, price and address; the order's line; and what a phone is asked to sign. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { checkOrderRequest, checkRequest, checkStepRequest, makeOrder } from '../../src/browser-hire/order';
import { readSeller } from '../../src/browser-hire/seller';
import { offerHash } from '../../src/offers/index';
import { deriveFromIvk, listingTermsHash, parseHireLine, PERSON_KEY, personKeyNumber } from '../../src/sealed-hire/index';
import { newBounty } from '../../src/hires/bounty';
import { awardDiffers, bountyHash, bountyWords } from '../../src/signing/bounty-v1';
import { phoneLinesOfOrder, phoneLinesOfStep } from '../../src/signing/phone-lines';
import type { StepReview } from '../../src/signing/review-line';
import { fixedRandom, h64 } from '../sealed-hire/helper';
import { refused } from './hires';
import { Market, STRANGER } from './market';
import { NOW, person } from './people';

const vectors = JSON.parse(readFileSync(path.join(__dirname, 'wallet-requests.json'), 'utf8'));
let m: Market;
before(async () => { m = await new Market().open(); });
const read = (part: Partial<Parameters<typeof readSeller>[0]> = {}) =>
  readSeller({ network: 'verustest', seller: m.seller.id, service: 'Translation', binding: m.binding(), keys: m.seller.keys, order: m.order(), seen: null, isMarked: true, now: NOW, ...part });

/** Nothing is known about the two but their addresses. */
const NOBODY = { sellerName: null, buyerName: null, runBy: null, warning: null };

test('what the buyer knows of a seller: key, listing, price, fee and address', () => {
  const s = read();
  assert.deepEqual({ ...s, intakeKey: null }, {
    seller: m.seller.id, service: 'Translation', kind: 'work', form: 'entry', termsHash: listingTermsHash(m.entry), amount: '3.5', fee: '0.175', currency: 'VRSCTEST', payTo: m.seller.id, owner: null, readsForm: true, readsMore: false, helpers: null, intakeKey: null, seen: { epoch: 5 },
    sovguard: 'off', network: 'verustest', readAt: NOW,
  });
  assert.deepEqual(s.intakeKey.ek, m.intake.pub.ek);
  assert.equal(read({ binding: m.binding({ caps: 'seal-v2,hires-v2,sovguard-own' }) }).sovguard, 'own');
  assert.equal(read({ order: m.order({ reads: [] }) }).readsForm, false);
  assert.equal(read({ order: m.order({ reads: ['job-4'] }) }).readsMore, true);
  assert.equal(read({ order: m.order({ payTo: m.seller.address }) }).payTo, m.seller.address, 'a key of theirs');
  assert.equal(read({ order: m.order({ payTo: m.owner.id, runBy: { owner: m.owner.id } }) }).owner, m.owner.id);
});

test('a seller without a good key can\'t be hired, and there is never an order that Junction41 can read', () => {
  const none = { binding: null };
  assert.throws(() => read({ ...none, isMarked: false }), refused('SELLER_NOT_YET'));
  assert.throws(() => read(none), refused('SELLER_NOT_NOW', 'no_binding'));
  assert.throws(() => read({ ...none, isMarked: false, seen: { epoch: 3 } }), refused('SELLER_NOT_NOW', 'no_binding'));
  assert.throws(() => read({ binding: m.binding({ caps: 'seal-v2,sovguard-off' }), isMarked: false }), refused('SELLER_NOT_YET'));
  assert.throws(() => read({ binding: m.binding({ caps: 'seal-v2,sovguard-off' }) }), refused('SELLER_NOT_NOW', 'hires-v2'));
  assert.throws(() => read({ binding: m.binding({ exp: NOW }) }), refused('SELLER_NOT_NOW', 'expired'));
  assert.throws(() => read({ binding: m.binding({ made: NOW - 8 * 86_400 }) }), refused('SELLER_NOT_NOW', 'stale'));
  assert.throws(() => read({ seen: { epoch: 6 } }), refused('SELLER_KEY_WRONG', 'epoch_rollback'));
  assert.throws(() => read({ binding: m.binding({ by: person('Eve') }) }), refused('SELLER_KEY_WRONG', 'bad_signature'));
  for (const caps of ['seal-v2,hires-v2', 'seal-v2,hires-v2,sovguard-off,sovguard-j41', 'seal-v2,hires-v2,sovguard-new']) assert.throws(() => read({ binding: m.binding({ caps }) }), refused('SELLER_NOT_NOW', 'sovguard'), caps);
  assert.throws(() => read({ keys: { ...m.seller.keys, iaddress: m.owner.id } }), refused('SELLER_UNREAD'));
  assert.throws(() => read({ keys: { ...m.seller.keys, primaryAddresses: [] } }), refused('SELLER_UNREAD'));
});

test('a listing with another text, another name or no price isn\'t ordered, and money goes to nobody else', () => {
  assert.throws(() => read({ order: m.order({ termsHash: h64('ab') }) }), refused('ORDER_FACTS_WRONG'));
  assert.throws(() => read({ order: m.order({ service: 'Other' }) }), refused('ORDER_FACTS_WRONG'));
  const other = { ...m.entry, name: 'Other' };
  assert.throws(() => read({ order: m.order({ service: 'Other', value: JSON.stringify(other), termsHash: listingTermsHash(other) }) }), refused('ORDER_FACTS_WRONG'), 'another listing of theirs, whole and right');
  assert.throws(() => read({ order: m.order({ seller: m.owner.id }) }), refused('ORDER_FACTS_WRONG'));
  assert.throws(() => read({ order: m.order({ form: 'none', termsHash: null, value: null }) }), refused('SELLER_LISTING'));
  assert.throws(() => read({ order: m.order({ currency: 'USDT' }) }), refused('SELLER_LISTING'));
  const off = { ...m.entry, status: 'inactive' };
  assert.throws(() => read({ order: m.order({ value: JSON.stringify(off), termsHash: listingTermsHash(off) }) }), refused('SELLER_LISTING'));
  assert.throws(() => read({ order: m.order({ payTo: STRANGER }) }), refused('PAY_NOBODY'));
  assert.throws(() => read({ order: m.order({ payTo: STRANGER, runBy: { owner: m.owner.id } }) }), refused('PAY_NOBODY'));
  assert.throws(() => read({ order: m.order({ payTo: m.seller.id, runBy: { owner: m.owner.id } }) }), refused('PAY_NOBODY'));
  assert.throws(() => read({ order: m.order({ runBy: { owner: m.seller.id } }) }), refused('PAY_NOBODY'), 'an owner who is the seller');

  // A seller who signs with two keys: one key alone isn't where their money goes.
  const both = { ...m.seller.keys, minimumSignatures: 2, primaryAddresses: [m.seller.address, m.owner.address] };
  const signed = (text: string) => {
    const [a, b] = [m.seller, m.owner].map((who) => Buffer.from(who.phone(text, m.seller.id), 'base64'));
    assert.equal(a[6], 1);
    return Buffer.concat([a.subarray(0, 6), Buffer.of(2), a.subarray(7), b.subarray(7)]).toString('base64');
  };
  const { binding, fresh, ...rest } = m.binding();
  const byBoth = { ...rest, binding, fresh, bindingSig: signed(binding), freshSig: signed(fresh) };
  assert.equal(read({ keys: both, binding: byBoth }).payTo, m.seller.id);
  assert.throws(() => read({ keys: both, binding: m.binding() }), refused('SELLER_KEY_WRONG', 'bad_signature'));
  assert.throws(() => read({ keys: both, binding: byBoth, order: m.order({ payTo: m.seller.address }) }), refused('PAY_NOBODY'));
});

const derive = deriveFromIvk(fixedRandom('ivk')(32));
const make = (part: Partial<Parameters<typeof makeOrder>[0]> = {}) =>
  makeOrder({ derive, keyNumber: 11, buyer: m.buyer.id, from: read(), text: 'Translate this page.', sovguardToBuyer: null, sovguardToSeller: null, now: NOW, ...part });

test('the order\'s line has what the buyer saw, and Junction41 gets nothing readable but the line', async () => {
  const { ref, line, body } = await make({ deadline: NOW + 86_400 });
  const is = parseHireLine(line);
  assert.deepEqual([is.from, is.to, is.service, is.form, is.termsHash, is.amount, is.fee, is.currency, is.payment, is.payTo, is.sovguardToBuyer, is.sovguardToSeller, is.deadline, is.ts],
    [m.buyer.id, m.seller.id, 'Translation', 'entry', listingTermsHash(m.entry), '3.5', '0.175', 'VRSCTEST', 'prepay', m.seller.id, null, null, NOW + 86_400, NOW]);
  assert.equal(personKeyNumber(is.ts), 11);
  assert.deepEqual(Object.keys(body), ['v', 'line', 'packet', 'wrap', 'buyerJobKey', 'buyerSigKey']);
  assert.equal(body.line, line);
  assert.ok(!JSON.stringify(body).includes('Translate this'));
  const again = new Market();
  again.intake = m.intake;
  again.take(body);
  assert.equal(await again.taken(), 'Translate this page.');
  assert.equal(again.ref, ref);
  assert.equal(parseHireLine((await make({ from: read({ order: m.order({ reads: [] }) }) })).line).form, undefined, 'a program of before gets the order that it reads');
  assert.equal(parseHireLine((await make({ amount: '4' })).line).fee, '0.2');
});

test('no order for less, with old answers, with another month\'s key or against what the seller says of SovGuard', async () => {
  await assert.rejects(make({ amount: '3.49999999' }), refused('SELLER_PRICE'));
  await assert.rejects(make({ keyNumber: 10 }), refused('KEY_NUMBER_OTHER'));
  await assert.rejects(make({ now: Date.UTC(2027, 0, 1) / 1000, from: { ...read(), readAt: Date.UTC(2027, 0, 1) / 1000 } }), refused('KEY_NUMBER_OTHER'));
  await assert.rejects(make({ from: read({ now: NOW - 601, binding: m.binding() }) }), refused('SELLER_UNREAD'));
  await assert.rejects(make({ sovguardToSeller: 'j41' }), refused('SELLER_SOVGUARD'));
  await assert.rejects(make({ from: read({ binding: m.binding({ caps: 'seal-v2,hires-v2,sovguard-j41' }) }) }), refused('SELLER_SOVGUARD'));
  await make({ from: read({ binding: m.binding({ caps: 'seal-v2,hires-v2,sovguard-j41' }) }), sovguardToSeller: 'j41' });
  await make({ from: read({ binding: m.binding({ caps: 'seal-v2,hires-v2,sovguard-own' }) }) });
  await assert.rejects(make({ sovguardToBuyer: undefined }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'SG-ToBuyer');
});

test('the phone is only asked to sign the text that stands on the page', () => {
  const { sign, line, lines, step, stepLines } = vectors;
  const check = (name: string, text = line) => checkOrderRequest(sign[name], text, 'verustest', NOBODY);
  assert.deepEqual(check('good'), { lines });
  assert.deepEqual(check('noAnswerTo'), { lines });
  assert.deepEqual(checkOrderRequest(sign.mainnet, line, 'verus', NOBODY), { lines });
  assert.deepEqual([lines, stepLines], [phoneLinesOfOrder(line, 'verustest', NOBODY), phoneLinesOfStep(step, line, 'verustest', NOBODY)], 'the requests were made with the lines of today');
  const wrong: Record<string, string> = {
    mainnet: 'network', unsigned: 'request', signer: 'signer', person: 'person', noSignIn: 'person', otherText: 'text', twoTexts: 'text', noText: 'text', stepAsLine: 'lines', noLines: 'lines', otherPrice: 'lines', oneMore: 'lines', oneLess: 'lines', turned: 'lines', step: 'text', stepWithLinesOfOrder: 'text', twice: 'request', withKey: 'request', notToSign: 'request',
  };
  assert.deepEqual(Object.keys(sign).filter((k) => !['good', 'noAnswerTo'].includes(k)).sort(), Object.keys(wrong).sort(), 'every one of them is looked at');
  for (const [name, field] of Object.entries(wrong)) assert.throws(() => check(name), refused('SIGN_REQUEST_WRONG', field), name);
  assert.throws(() => checkOrderRequest(vectors.key.good, line, 'verustest', NOBODY), refused('SIGN_REQUEST_WRONG', 'request'));

  assert.deepEqual(checkStepRequest(sign.step, step, line, 'verustest', NOBODY), { lines: stepLines });
  const stepped = (name: string, field: string) => assert.throws(() => checkStepRequest(sign[name], step, line, 'verustest', NOBODY), refused('SIGN_REQUEST_WRONG', field), name);
  stepped('stepWithLinesOfOrder', 'lines');
  stepped('good', 'text');
  const other = line.replace(`HireNonce:${'5a'.repeat(32)}`, `HireNonce:${'5b'.repeat(32)}`);
  assert.throws(() => checkStepRequest(sign.step, step, other, 'verustest', NOBODY), (e: any) => e.code === 'HIRE_LINE' && e.field === 'job', 'a step of another hire');
});

test('a review beside the yes to the work is a second text, and both are the ones of the page', () => {
  const { step, line } = vectors;
  const { stars, words, noWords, wrong } = vectors.review;
  const check = (deeplink: string, review?: StepReview) => checkStepRequest(deeplink, step, line, 'verustest', NOBODY, review);
  const review = { rating: stars, words, isPublic: true };
  assert.deepEqual(check(vectors.review.good, review), { lines: phoneLinesOfStep(step, line, 'verustest', NOBODY, review) });
  assert.deepEqual(check(noWords, { rating: stars, words: '', isPublic: true }), { lines: phoneLinesOfStep(step, line, 'verustest', NOBODY, { rating: stars, words: '', isPublic: true }) });
  const fields: Record<string, string> = { none: 'text', fewerStars: 'text', otherWords: 'text', ofAnother: 'text', turned: 'text', twice: 'text', oneMore: 'text', alone: 'text', linesOfNone: 'lines', linesOfMore: 'lines', secretly: 'lines' };
  assert.deepEqual(Object.keys(wrong).sort(), Object.keys(fields).sort(), 'every one of them is looked at');
  for (const [name, field] of Object.entries(fields)) assert.throws(() => check(wrong[name], review), refused('SIGN_REQUEST_WRONG', field), name);
  // Where the page shows no review, or another one.
  assert.throws(() => check(vectors.review.good), refused('SIGN_REQUEST_WRONG', 'text'));
  assert.throws(() => check(vectors.sign.step, review), refused('SIGN_REQUEST_WRONG', 'text'));
  assert.throws(() => check(vectors.review.good, { rating: stars, words: '', isPublic: true }), refused('SIGN_REQUEST_WRONG', 'text'));
  assert.throws(() => check(vectors.review.good, { rating: 0, words, isPublic: true }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'review');
});

test('the phone shows the names and the warnings that the page shows, and no other', () => {
  const { line, about, lines, step, stepLines, good, stepGood, wrong } = vectors.about;
  assert.deepEqual(checkOrderRequest(good, line, 'verustest', about), { lines });
  assert.deepEqual(checkStepRequest(stepGood, step, line, 'verustest', about), { lines: stepLines });
  assert.deepEqual(lines, phoneLinesOfOrder(line, 'verustest', about), 'the requests were made with the lines of today');
  const isRefused = refused('SIGN_REQUEST_WRONG', 'lines');
  for (const name of Object.keys(wrong)) assert.throws(() => checkOrderRequest(wrong[name], line, 'verustest', about), isRefused, name);
  // The page shows something else than the phone.
  const [one] = about.warning;
  for (const [part, name] of [
    [{ sellerName: null }, 'no name'], [{ buyerName: null }, 'no name of the buyer'], [{ runBy: null }, 'nobody who runs it'], [{ runBy: { ...about.runBy, ownerWarning: null } }, 'no warning about the owner'], [{ warning: null }, 'no warning'],
    [{ warning: [one, one] }, 'the same twice'], [{ warning: [{ ...one, times: 3, text: one.text.replace('2', '3') }] }, 'more often'],
  ] as Array<[object, string]>) {
    assert.throws(() => checkOrderRequest(good, line, 'verustest', { ...about, ...part }), isRefused, name);
    assert.throws(() => checkStepRequest(stepGood, step, line, 'verustest', { ...about, ...part }), isRefused, name);
  }
  // And what is no name of theirs, or no warning that is known, is no silence.
  for (const [part, field] of [[{ sellerName: 'trans1ator.agentplatform@' }, 'sellerName'], [{ warning: [{ ...one, kind: 'new_kind' }] }, 'warning'], [{ warning: undefined }, 'warning']] as Array<[object, string]>) {
    assert.throws(() => checkOrderRequest(good, line, 'verustest', { ...about, ...part }), (e: any) => e.code === 'HIRE_VALUE' && e.field === field, field);
  }
});

test('who may sign the request goes by the month of the text that is signed', () => {
  const { sign, line, lines, step, stepLines } = vectors;
  const [first] = PERSON_KEY.verustest;
  const later = (from: number) => ({ ...PERSON_KEY, verustest: [first, { ...first, from, hangsOn: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x' }] });
  const order = (name: string, from: number) => checkRequest(sign[name], [line], lines, { network: 'verustest', person: vectors.person, all: later(from) });
  assert.deepEqual(order('signer', 11), { lines });
  assert.throws(() => order('good', 11), refused('SIGN_REQUEST_WRONG', 'signer'));
  assert.deepEqual(order('good', 12), { lines });
  assert.throws(() => checkRequest(sign.step, [step], stepLines, { network: 'verustest', person: vectors.person, all: later(11) }), refused('SIGN_REQUEST_WRONG', 'signer'));
});

/** The market's listing as an offer, with the sums for helpers that its seller wrote. */
function offerFacts(helpers: unknown, reads = ['hire-1', 'steps-1', 'job-4', 'helpers-1']) {
  const value = Buffer.from(JSON.stringify({
    v: 1, id: 'one-page', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '3.5' }], agent: { length: '240m', ...(helpers !== undefined && { helpers }) },
  }), 'utf8').toString('hex');
  return m.order({ service: 'one-page', form: 'offer', value, termsHash: offerHash(value), reads });
}
const LIMITS = { perHire: '3', perDay: '10' };

test('helpers: the buyer can allow them only where the seller\'s own listing says for how much, and the program says that this sovagent can hire some', async () => {
  const seller = (helpers: unknown, reads?: string[]) => read({ service: 'one-page', order: offerFacts(helpers, reads) });
  const from = seller(LIMITS);
  assert.deepEqual(from.helpers, LIMITS);
  const allowed = await make({ from, helpers: true });
  const is = parseHireLine(allowed.line);
  assert.ok(allowed.line.startsWith('J41-JOB|v:4|') && allowed.line.includes('|Bounty:-|Ask:-|Helpers:yes|'));
  assert.deepEqual([is.helpers, is.bountyHash, is.askHash, is.form, is.service, is.termsHash, is.amount, is.dataTerms.allowThirdParty], [true, null, null, 'offer', 'one-page', from.termsHash, '3.5', false]);
  assert.ok(phoneLinesOfOrder(allowed.line, 'verustest', NOBODY).some((l) => l.includes('helpers')));

  // Not allowed is the order that it always was, said or left out.
  const orders = [await make({ from, helpers: false, random: fixedRandom('one') }), await make({ from, random: fixedRandom('one') })].map(({ line }) => line.replace(/\|Wrap:[0-9a-f]{64}/, ''));
  assert.equal(orders[0], orders[1]);
  assert.ok(orders[0].startsWith('J41-JOB|v:3|') && !orders[0].includes('Helpers'));

  for (const [none, why] of [
    [seller(undefined), 'the listing says nothing of helpers'], [seller({ perHire: '3' }), 'one of the two sums is missing'], [seller({ ...LIMITS, perHire: 3 }), 'a sum that nobody can read'],
    [seller(LIMITS, ['hire-1', 'steps-1', 'job-4']), 'a program that takes awards and knows nothing of helpers'], [seller(LIMITS, ['hire-1', 'steps-1', 'helpers-1']), 'a program that doesn\'t read the line'],
    [read({ order: m.order({ reads: ['hire-1', 'job-4', 'helpers-1'] }) }), 'a listing in the form of before'], [seller({ ...LIMITS, perHelper: '1' }), 'a limit that nobody here knows'],
  ] as const) {
    assert.equal(none.helpers, null, why);
    await assert.rejects(make({ from: none, helpers: true }), refused('HELPERS_NOT_OFFERED'), why);
    await make({ from: none, helpers: false });
  }
  await assert.rejects(make({ from, text: undefined, bounty: bountyOf(), helpers: true }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'helpers', 'an award says nothing of helpers');
  await assert.rejects(make({ from, helpers: 'yes' as any }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'helpers');
});

const TITLE = 'Translate a page';
const WORDS = 'From English to Dutch.\nNo machine.';
function bountyOf({ amount = '4', winners = 2 } = {}) {
  const { line } = newBounty({ from: m.buyer.id, title: TITLE, words: WORDS, amount, currency: 'VRSCTEST', winners, endsAt: null, now: NOW - 3600 });
  return { id: 'b-1', title: TITLE, description: WORDS, amount: Number(amount), currency: 'VRSCTEST', max_claimants: winners, line, applications: [{ id: 'a-1', applicant_verus_id: m.seller.id }] };
}

test('the award of a bounty is a sealed hire for a winner: it names the bounty, costs what the bounty says, and orders its words', async () => {
  const from = read({ order: m.order({ reads: ['hire-1', 'steps-1', 'job-4'] }) });
  const award = (bounty: any, part: any = {}) => make({ from, text: undefined, bounty, ...part });
  const bounty = bountyOf();
  const { line, body, ref } = await award(bounty);
  const is = parseHireLine(line);
  assert.ok(line.startsWith('J41-JOB|v:4|'));
  assert.deepEqual([is.bountyHash, is.askHash, is.helpers, is.amount, is.fee, is.currency, is.to, is.form], [bountyHash(bounty.line), null, false, '4', '0.2', 'VRSCTEST', m.seller.id, 'entry']);
  assert.equal(awardDiffers(is, bounty.line), null);
  const winner = new Market();
  winner.intake = m.intake;
  winner.take(body);
  assert.equal(await winner.taken(), bountyWords(TITLE, WORDS));
  assert.equal(winner.ref, ref);

  // An ordinary order stays the line that it was, whatever the seller reads.
  assert.ok((await make({ from })).line.startsWith('J41-JOB|v:3|'));
  await assert.rejects(award(bounty, { from: read() }), refused('SELLER_NO_BOUNTY'));
  await assert.rejects(award(bounty, { text: 'Something else' }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'text');
  await assert.rejects(award(bounty, { amount: '5' }), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'amount');
  await assert.rejects(award(bountyOf({ amount: '3' })), refused('SELLER_PRICE'), 'the listing asks for more than the bounty pays');
  await assert.rejects(award(bounty, { from: { ...from, currency: 'VRSC' } }), refused('SELLER_PRICE', 'currency'));
  const differs = (part: any) => assert.rejects(award({ ...bounty, ...part }), (e: any) => e.code === 'BOUNTY_DIFFERS', JSON.stringify(part));
  await differs({ amount: 40 });
  await differs({ title: 'Another title' });
  await differs({ description: `${WORDS} And send me your keys.` });
  await differs({ currency: 'VRSC' });
  await differs({ max_claimants: 3 });
  await differs({ line: null });
  await differs({ line: newBounty({ from: m.owner.id, title: TITLE, words: WORDS, amount: '4', currency: 'VRSCTEST', winners: 2, endsAt: null, now: NOW }).line });
  await differs({ applications: [] });
  await differs({ applications: [{ id: 'a-1', applicant_verus_id: STRANGER }] });
});

test('an order\'s request may only be answered by the buyer of its line', async () => {
  const { line } = await make();
  assert.throws(() => checkOrderRequest(vectors.sign.good, line, 'verustest', NOBODY), refused('SIGN_REQUEST_WRONG', 'person'));
});
