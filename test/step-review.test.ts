/** A review that goes with the buyer's yes to the work of a sealed hire: a text of its own, signed with the same scan. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_ROOM, phoneLinesOfStep, type PhoneAbout } from '../src/signing/phone-lines';
import { buildReviewMessage } from '../src/signing/job-request';
import { reviewOfStep, type StepReview } from '../src/signing/review-line';
import { buildDispute, buildHireLine, buildKeysLost, jobRef } from '../src/sealed-hire/format/lines';
import { buildCompleteMessage, buildDisputeWithdrawMessage } from '../src/signing/step-messages';

const h64 = (two: string): string => two.repeat(32);
const [FROM, TO] = ['iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x', 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR'];
const TS = 1_798_459_200; // 28 December 2026, 12:00 UTC
const orderOf = (hireNonce = h64('5a')): string => buildHireLine({
  from: FROM, to: TO, service: 'Translation', form: 'entry', termsHash: h64('a1'), hireNonce, descCommit: h64('a2'), packetHash: h64('a3'), buyerSigKeyHash: h64('a4'), buyerJobKeyId: h64('a5'), wrapHash: h64('a6'),
  amount: '3.5', fee: '0.175', currency: 'VRSCTEST', payment: 'prepay', payTo: TO, sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: TS,
});
const LINE = orderOf();
const ref = jobRef(LINE);
const YES = buildCompleteMessage(ref, TS + 600);
const NOBODY: PhoneAbout = { sellerName: null, buyerName: null, runBy: null, warning: null };
const lines = (text: string, review?: StepReview, about = NOBODY): string[] => phoneLinesOfStep(text, LINE, 'verustest', about, review);
const isValue = (e: any): boolean => e.name === 'HireTextError' && e.code === 'HIRE_VALUE' && e.field === 'review';

test('its text is the one of every review of a job: of this hire and its seller, made at the time of the yes', () => {
  const text = reviewOfStep(YES, LINE, { rating: 4, words: 'Quick and good.', isPublic: true });
  assert.equal(text, `J41-REVIEW|Agent:${TO}|Job:${ref}|Rating:4|Msg:Quick and good.|Ts:${TS + 600}|I submit this review for a completed job.`);
  assert.equal(text, buildReviewMessage({ agentVerusId: TO, jobHash: ref, rating: 4, message: 'Quick and good.', timestamp: TS + 600 }));
  assert.equal(reviewOfStep(YES, LINE, { rating: 1, words: '', isPublic: false }), buildReviewMessage({ agentVerusId: TO, jobHash: ref, rating: 1, timestamp: TS + 600 }), 'stars alone');
});

test('the phone says the stars, and that everybody can read the review where they can', () => {
  const [accepts, forGood, ...hire] = lines(YES);
  assert.deepEqual(lines(YES, { rating: 4, words: 'Quick and good.', isPublic: true }), [accepts, forGood, 'Your review: 4 of 5 stars. Everybody can read it.', ...hire]);
  assert.deepEqual(lines(YES, { rating: 1, words: '', isPublic: true }), [accepts, forGood, 'Your review: 1 of 5 stars. Everybody can read it.', ...hire], 'stars alone');
  assert.deepEqual(lines(YES, { rating: 1, words: '', isPublic: false }), [accepts, forGood, 'Your review: 1 of 5 stars.', ...hire], 'of a hire that was paid in private');
  assert.deepEqual(lines(YES, undefined), [accepts, forGood, ...hire]);
});

test('it goes with the yes to this hire and with no other step', () => {
  const review = { rating: 5, words: '', isPublic: true };
  for (const text of [buildDisputeWithdrawMessage(ref, TS), buildDispute({ ref, reason: null, ts: TS }), buildKeysLost({ ref, ts: TS })]) {
    assert.throws(() => lines(text, review), isValue, text);
    assert.throws(() => reviewOfStep(text, LINE, review), isValue, text);
  }
  assert.throws(() => reviewOfStep(YES, orderOf(h64('5b')), review), (e: any) => e.name === 'HireTextError' && e.code === 'HIRE_LINE' && e.field === 'job', 'of another hire');
});

test('one to five whole stars, at most a thousand characters, and no words that the phone wouldn\'t call public', () => {
  const isPublic = true;
  for (const review of [{ rating: 0, words: '', isPublic }, { rating: 6, words: '', isPublic }, { rating: 4.5, words: '', isPublic }, { rating: '4', words: '', isPublic }, { rating: 4, isPublic }, { rating: 4, words: null, isPublic }, { words: 'x', isPublic },
    { rating: 4, words: 'x'.repeat(1001), isPublic }, { rating: 4, words: '' }, { rating: 4, words: 'x', isPublic: false }, null, 4]) {
    assert.throws(() => reviewOfStep(YES, LINE, review as any), isValue, JSON.stringify(review));
    assert.throws(() => lines(YES, review as any), isValue, JSON.stringify(review));
  }
});

test('both texts and all lines fit into one code, or none is made', () => {
  const size = (review: StepReview, about = NOBODY): number => [YES, reviewOfStep(YES, LINE, review), ...lines(YES, review, about)].reduce((sum, t) => sum + Buffer.byteLength(t) + 2, 0);
  let most = 0;
  for (let n = 0; n <= 1000; n += 1) {
    try { assert.ok(size({ rating: 5, words: 'x'.repeat(n), isPublic: true }) <= PHONE_ROOM, String(n)); assert.equal(most, Math.max(0, n - 1)); most = n; } catch (e) { if (!isValue(e)) throw e; }
  }
  assert.ok(most >= 600, `room for ${most} letters`);
  assert.throws(() => lines(YES, { rating: 5, words: '語'.repeat(most / 2), isPublic: true }), isValue, 'bytes count, and not letters');
  // The words take the room, so the warnings are only counted.
  const text = "1 buyer paid and didn't get the work, on 3 December";
  const about = { ...NOBODY, warning: Array.from({ length: 4 }, () => ({ kind: 'not_delivered', times: 1, last: '2026-12-03', text })) };
  assert.equal(lines(YES, { rating: 5, words: '', isPublic: true }, about).filter((l) => l.endsWith(text)).length, 4);
  const short = lines(YES, { rating: 5, words: 'x'.repeat(most - 80), isPublic: true }, about);
  assert.ok(!short.some((l) => l.endsWith(text)) && short.some((l) => l.startsWith('4 warnings about who you hire')));
  assert.ok(size({ rating: 5, words: 'x'.repeat(most - 80), isPublic: true }, about) <= PHONE_ROOM);
});
