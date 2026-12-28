/** The rules about money inside a sealed hire, each on its own: what a request for more says, how a dispute was answered, and when a step can come. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerHead, answerStands, askRows, buildDisputeAnswerV1, buildMoreV1, canStep, costsOwner, eventFits, hireFee, readMoreYesV1, readSignedAnswer, reworkUntil, stepHash, wordsForAsks, yesToAsk,
  type AnswerInHire, type AskRow, type AskWords, type MoreV1Facts,
} from '../src/index';

const [BUYER, SELLER, OWNER] = ['iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x', 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW', 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg'];
const NOW = 1766469600;
const h64 = (two: string) => two.repeat(32);
const REF = h64('a1');
const [W1, W2, W3] = [h64('b1'), h64('b2'), h64('b3')];

const answered = (part: any = {}): AnswerInHire => ({
  no: 5, isOwners: false, ...readSignedAnswer(REF, buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: '1', currency: 'VRSCTEST', wordsHash: W1, ts: NOW, ...part })),
});
const before = (action: string, no = 5): AnswerInHire => ({ no, isOwners: false, ...readSignedAnswer(REF, `J41-DISPUTE-RESPOND|Job:${REF}|Action:${action}|Ts:${NOW}|I have responded to this dispute.`) });
const said = (text: string, no = 4, commit = W1) => ({ no, commit, text });
const stands = (shown: any, answers: AnswerInHire[], words: any[], hire: any = {}) => answerStands(shown, { answers, words, seller: SELLER, payTo: SELLER, currency: 'VRSCTEST', ...hire })!;
const REWORK = { action: 'rework', rework_cost: 1 };
const WORDS = said('Rework for 1 VRSCTEST.\nI do it again.');

test('an answer stands only where what is shown, what was signed and what was written say the same', () => {
  assert.deepEqual(stands(REWORK, [answered()], [WORDS]), { action: 'rework', refundPercent: null, reworkCost: '1', currency: 'VRSCTEST', code: null, line: answered().line });
  const no = (code: string, ...p: Parameters<typeof stands>) => { const is = stands(...p); assert.deepEqual([is.code, is.line], [code, null]); };
  no('HIRE_ANSWER_DIFFERS', REWORK, [answered({ amount: '7' })], [WORDS]);
  no('HIRE_ANSWER_DIFFERS', REWORK, [answered({ amount: '7' })], []);
  no('HIRE_ANSWER_DIFFERS', REWORK, [answered()], [said('Rework for 1 Bridge.vETH.')]);
  assert.equal(stands(REWORK, [answered()], [said('Rework for 1 VRSC.')]).code, null, 'the coin of the chain has two names');
  no('HIRE_ANSWER_DIFFERS', REWORK, [answered()], [said('Rework for 2 VRSCTEST.')]);
  assert.equal(stands(REWORK, [answered({ wordsHash: null })], []).code, null, 'the signed numbers need no words');
  // An answer of another hire decides nothing here.
  const others = buildDisputeAnswerV1({ ref: h64('c1'), action: 'rework', percent: null, amount: '1', currency: 'VRSCTEST', wordsHash: W1, ts: NOW });
  assert.deepEqual(readSignedAnswer(REF, others), { action: null, said: null, words: null, line: null });
  assert.equal(readSignedAnswer(REF, `J41-DISPUTE-RESPOND|Job:${h64('c1')}|Action:refund|Ts:1|`).action, null);
  assert.equal(answerStands({ action: 'pending' }, { answers: [answered()], words: [], seller: SELLER, payTo: SELLER, currency: 'VRSCTEST' }), null);
});

test('an answer without signed numbers has them in the words between the answer before it and itself', () => {
  assert.equal(stands(REWORK, [before('rework')], [WORDS]).code, null);
  const refund = { action: 'refund', refund_percent: 50 };
  assert.equal(stands(refund, [before('rejected')], [said('Refund: 50 %.')]).code, 'HIRE_ANSWER_DIFFERS', 'they signed that they reject it');
  assert.equal(stands(REWORK, [before('rework')], [said('Rework for 1 VRSCTEST.', 6)]).code, 'HIRE_ANSWER_WORDLESS', 'written after the answer');
  assert.equal(stands(REWORK, [before('rework', 3), before('rework', 8)], [said('Rework for 1 VRSCTEST.', 2)]).code, 'HIRE_ANSWER_WORDLESS', 'the words of the answer before');
  assert.equal(stands(REWORK, [before('rework', 3), before('rework', 8)], [said('Rework for 9 VRSCTEST.', 2), said('Rework for 1 VRSCTEST.', 7)]).code, null);
  // Somebody runs the seller for its owner: an unsigned price is the owner's to say.
  assert.equal(stands(REWORK, [before('rework')], [WORDS], { payTo: OWNER }).code, 'HIRE_ANSWER_DIFFERS');
  assert.equal(stands(REWORK, [{ ...before('rework'), isOwners: true }], [WORDS], { payTo: OWNER }).code, null);
  assert.equal(stands({ action: 'rework', rework_cost: 0 }, [before('rework')], [said('Rework at no cost.')], { payTo: OWNER }).code, null);
});

test('the first line of an answer, and which answer costs the owner money', () => {
  assert.deepEqual(answerHead('Refund: 12.5 %.\nSorry.'), { action: 'refund', refundPercent: 12.5, reworkCost: null, currency: null });
  for (const text of ['', 'Refund: 50 %', ' Refund: 50 %.', 'I say:\nRefund: 50 %.', 'Rework for -1 VRSCTEST.']) assert.equal(answerHead(text), null, text);
  const line = (part: any) => buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: '0', currency: 'VRSCTEST', wordsHash: null, ts: NOW, ...part });
  assert.deepEqual([line({}), line({ amount: '1' }), line({ action: 'refund', percent: 1, amount: '1' }), line({ action: 'rejected', amount: null, currency: '' }), 'what?'].map(costsOwner), [false, true, true, false, true]);
});

const about = { amount: '2', currency: 'VRSCTEST', tokens: 100 };
const words = (part: any = {}): AskWords => ({ no: 1, commit: W1, what: 'time', text: 'One more page', ...part, about: { ...about, ...part.about } });
const more = (part: Partial<MoreV1Facts> = {}) => {
  const amount = part.amount ?? '2';
  return { text: buildMoreV1({ ref: REF, what: 'time', amount, fee: hireFee(amount), currency: 'VRSCTEST', minutes: 10, wordsHash: W1, ts: NOW, ...part }), signature: 'x' };
};
const row = (part: Partial<AskRow> = {}): AskRow => ({ id: 'a', what: 'time', by: 'seller', amount: 2, currency: 'VRSCTEST', tokens: 100, status: 'pending', signed: null, ...part });
const codes = (rows: AskRow[], all: AskWords[]) => [...wordsForAsks(rows, all).values()].map((f) => f.code ?? f.words!.commit);

test('a request has the words that say the same, and no words belong to two requests', () => {
  assert.deepEqual(codes([row()], [words()]), [W1]);
  for (const other of [{ amount: 3 }, { currency: 'VRSC' }, { tokens: 7 }, { tokens: null }]) {
    assert.deepEqual(codes([row(other)], [words()]), ['HIRE_AMOUNT_DIFFERS'], JSON.stringify(other));
    assert.deepEqual(codes([row({ ...other, signed: more() })], [words()]), ['HIRE_AMOUNT_DIFFERS'], `signed ${JSON.stringify(other)}`);
  }
  assert.deepEqual(codes([row({ what: 'budget' })], [words()]), ['HIRE_ASK_NONE']);
  assert.deepEqual(codes([row({ signed: more({ wordsHash: W3 }) })], [words()]), ['HIRE_ASK_NONE'], 'it names words that aren\'t there');
  assert.deepEqual(codes([row({ signed: { text: 'x', signature: 'x' } })], [words()]), ['HIRE_ASK_NONE']);
  assert.deepEqual(codes([row({ signed: more() }), row({ id: 'b', signed: more() })], [words()]), [W1, 'HIRE_ASK_NONE'], 'signed twice for the same words');
  assert.deepEqual(codes([row(), row({ id: 'b' }), row({ id: 'c' })], [words(), words({ no: 2, commit: W2 })]), [W1, W2, 'HIRE_ASK_NONE']);
  assert.equal(wordsForAsks([row(), row({ id: 'b', signed: more() })], [words()]).get('a')!.code, 'HIRE_ASK_NONE', 'the signed one takes its own words first');
  // A budget that was agreed to stands among the extensions.
  assert.deepEqual(codes([row({ status: 'approved' })], [words({ what: 'budget' })]), [W1]);
  assert.deepEqual(codes([row()], [words({ what: 'budget' })]), ['HIRE_ASK_NONE'], 'one that waits isn\'t');
});

test('a yes is only written to a request that says what its words and the hire say', () => {
  const hire = { ref: REF, currency: 'VRSCTEST' };
  const signed = more();
  const yes = readMoreYesV1(yesToAsk(row({ signed }), words(), hire, NOW + 5)!);
  assert.deepEqual(yes, { ref: REF, line: stepHash(signed.text), amount: '2', currency: 'VRSCTEST', ts: NOW + 5 });
  const none = (r: Partial<AskRow>, w: any = {}, h: any = {}) => assert.equal(yesToAsk(row({ signed, ...r }), words(w), { ...hire, ...h }, NOW), null, JSON.stringify([r, w, h]));
  none({ signed: null });
  none({ signed: { text: 'x', signature: 'x' } });
  none({ signed: more({ ref: h64('c1') }) });
  none({ signed: more({ what: 'budget' }) });
  none({ what: 'budget' });
  none({ signed: more({ amount: '20' }) });
  none({ signed: more({ fee: '1.9' }) });
  none({ signed: more({ currency: 'VRSC' }) });
  none({}, { commit: W2 });
  none({}, { about: { amount: '1' } });
});

test('Junction41\'s two lists of requests, and the price of a rework is none of them', () => {
  const line = { from: BUYER, to: SELLER, currency: 'VRSCTEST' };
  const rows = askRows({
    extensions: [{ id: 'a', requester: SELLER, amount: 1, status: 'pending', estimatedTokens: 5 }, { id: 'b', kind: 'rework', requester: SELLER, amount: 9, status: 'approved' }, { id: '../x', requester: BUYER, amount: 1, status: 'pending' }],
    budgets: [{ id: 'c', requester: 'buyer', amount: 2, currency: 'VRSC', status: 'pending' }, { id: 'd', requester: 'somebody', amount: 2, status: 'pending' }],
  }, line);
  assert.deepEqual(rows.map((r) => [r.id, r.what, r.by, r.currency, r.tokens]), [['a', 'time', 'seller', 'VRSCTEST', 5], ['c', 'budget', 'buyer', 'VRSC', null], ['d', 'budget', null, 'VRSCTEST', null]]);
  assert.deepEqual(askRows({}, line), []);
});

test('who can take which step in the log, where somebody runs the seller for its owner', () => {
  const steps = { ref: REF, owner: OWNER };
  const fits = (event: string, by: string, text: string, owner: string | null = OWNER) => eventFits({ event, by, text, signature: 'x' }, { ...steps, owner });
  const answer = (part: any) => buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: '0', currency: 'VRSCTEST', wordsHash: null, ts: NOW, ...part });
  assert.deepEqual([fits('dispute_answered', SELLER, answer({})), fits('dispute_answered', OWNER, answer({})), fits('dispute_answered', SELLER, answer({ amount: '1' })), fits('dispute_answered', OWNER, answer({ amount: '1' }))], [true, true, false, true]);
  assert.equal(fits('dispute_answered', SELLER, answer({ amount: '1' }), null), true, 'nobody else owns it');
  const lost = `J41-KEYS-LOST|v:2|${REF}|Ts:${NOW}`;
  assert.deepEqual([fits('keys_lost', SELLER, lost), fits('keys_lost', OWNER, lost)], [true, false], 'the owner signs only answers');
});

test('a second complaint comes only against the seller\'s own, or when their rework is late', () => {
  const at = (s: number) => new Date(s * 1000).toISOString();
  assert.equal(reworkUntil({ deadline_owner: 'seller', deadline_at: at(NOW) }), NOW);
  assert.equal(reworkUntil({ deadline_owner: 'buyer', deadline_at: at(NOW) }), null);
  assert.equal(reworkUntil({ deadline_owner: 'seller', deadline_at: null }), null);
  const paid = { agentTxid: 'x', platformFeeTxid: 'y', verified: true } as any;
  const can = (status: string, dispute: any, payment = paid) => canStep('dispute', { status, payment } as any, { dispute, seller: SELLER, now: NOW });
  const late = { deadline_owner: 'seller', deadline_at: at(NOW) };
  assert.deepEqual([can('rework', late), can('rework', { ...late, deadline_at: at(NOW + 1) }), can('rework', { ...late, deadline_owner: 'buyer' }), can('rework', null)], [true, false, false, false]);
  assert.deepEqual([can('disputed', { raised_by: SELLER }), can('disputed', { raised_by: BUYER }), can('disputed', { raised_by: SELLER, action: 'refund' })], [true, false, false]);
});
