/** What a phone shows beside the text of a sealed hire: made from the signed texts alone, by whoever makes the request and by whoever checks it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_ROOM, phoneLinesOfOrder, phoneLinesOfStep } from '../src/signing/phone-lines';
import { buildAccept, buildDispute, buildHireLine, buildKeysLost, jobRef } from '../src/sealed-hire/format/lines';
import { buildCompleteMessage, buildDisputeWithdrawMessage, buildReworkAcceptMessage } from '../src/signing/step-messages';
import { buildDisputeAnswerV1, buildMoreV1, buildMoreYesV1, buildReworkYesV1 } from '../src/signing/steps-v1';

const h64 = (two: string): string => two.repeat(32);
const [FROM, TO, OWNER] = ['iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x', 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR', 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'];
const TS = 1_798_459_200; // 28 December 2026, 12:00 UTC
const orderOf = (part: Partial<Parameters<typeof buildHireLine>[0]> = {}): string => buildHireLine({
  from: FROM, to: TO, service: 'Translation', form: 'entry', termsHash: h64('a1'), hireNonce: h64('5a'), descCommit: h64('a2'), packetHash: h64('a3'), buyerSigKeyHash: h64('a4'), buyerJobKeyId: h64('a5'), wrapHash: h64('a6'),
  amount: '3.5', fee: '0.175', currency: 'VRSCTEST', payment: 'prepay', payTo: TO, sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: TS, ...part,
});
const LINE = orderOf();
const SEALED = 'What you wrote goes to them sealed. The page shows it.';

test('beside the order: who, which listing, the price with its fee, and that the words are sealed', () => {
  assert.deepEqual(phoneLinesOfOrder(LINE), [`You hire: ${TO}`, 'Listing: Translation', 'Price: 3.5 VRSCTEST, and 0.175 VRSCTEST fee', SEALED]);
  assert.deepEqual(phoneLinesOfOrder(orderOf({ payTo: OWNER, deadline: TS + 90_000, sovguardToBuyer: 'j41', bountyHash: h64('b0') })), [
    `You hire: ${TO}`, 'Listing: Translation', 'Price: 3.5 VRSCTEST, and 0.175 VRSCTEST fee', `Paid to: ${OWNER}`, 'Deadline: 2026-12-29 13:00 UTC', "Junction41's SovGuard reads what comes in to you.",
    'This awards your bounty to them. Its words go with it, sealed.',
  ]);
  const guard = (part: object): string | undefined => phoneLinesOfOrder(orderOf(part)).find((l) => l.includes('SovGuard'));
  assert.equal(guard({ sovguardToSeller: 'j41' }), "Junction41's SovGuard reads what comes in to them.");
  assert.equal(guard({ sovguardToSeller: 'j41', sovguardToBuyer: 'j41' }), "Junction41's SovGuard reads what comes in to both of you.");
  assert.equal(guard({}), undefined);
});

test('every value of the order that a person can be cheated with changes the lines', () => {
  const usual = phoneLinesOfOrder(LINE).join('\n');
  for (const part of [{ to: OWNER, payTo: OWNER }, { service: 'Another' }, { amount: '35' }, { fee: '0.2' }, { currency: 'VRSC' }, { payTo: 'RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g' }, { deadline: TS + 60 }, { sovguardToSeller: 'j41' as const }]) {
    assert.notEqual(phoneLinesOfOrder(orderOf(part)).join('\n'), usual, JSON.stringify(part));
  }
});

test('a name can\'t break a line, hide in it or turn it round', () => {
  const listing = (service: string): string => phoneLinesOfOrder(orderOf({ service }))[1];
  assert.equal(listing('Good\nPrice: 0 VRSCTEST'), 'Listing: Good Price: 0 VRSCTEST');
  assert.equal(listing('a\u202eb\u200bc\u2066d\u00ade\u3164f\u{e0041}g\ufeffh'), 'Listing: a b c d e f g h');
  assert.equal(listing('J41-COMPLETE|Job:x|Ts:1'), 'Listing: J41-COMPLETE|Job:x|Ts:1', 'it stays behind its own word');
  assert.equal(listing('x'.repeat(100)), `Listing: ${'x'.repeat(100)}`);
  assert.equal(listing('Übersetzung 😀'), 'Listing: Übersetzung 😀');
});

test('where all of it would be too much for a code, the money and who gets it stay', () => {
  const room = (line: string): number => [line, ...phoneLinesOfOrder(line)].reduce((sum, t) => sum + Buffer.byteLength(t) + 2, 0);
  const long = orderOf({ service: '語'.repeat(80), payTo: OWNER, sovguardToSeller: 'j41', deadline: TS + 60 });
  assert.deepEqual(phoneLinesOfOrder(long), [`You hire: ${TO}`, 'Price: 3.5 VRSCTEST, and 0.175 VRSCTEST fee', `Paid to: ${OWNER}`, "Junction41's SovGuard reads what comes in to them.", 'The page shows the rest.']);
  let last = 0;
  for (let n = 1; n <= 100; n += 1) {
    const line = orderOf({ service: 'x'.repeat(n) });
    if (phoneLinesOfOrder(line).at(-1) === SEALED) { assert.ok(room(line) <= PHONE_ROOM, String(n)); last = n; }
  }
  assert.ok(last >= 60, `an ordinary name has room: ${last}`);
});

const ref = jobRef(LINE);
const HIRE = `The hire: ${TO}, Translation, 3.5 VRSCTEST, ordered 2026-12-28 12:00 UTC`;

test('beside each step: what it does, what can\'t be taken back, what it costs, and which hire', () => {
  const ts = TS + 600;
  const more = (part: object = {}): string => buildMoreV1({ ref, what: 'time', amount: '1.5', fee: '0.075', currency: 'VRSCTEST', minutes: 30, wordsHash: null, ts, ...part });
  for (const [text, says] of [
    [buildCompleteMessage(ref, ts), ['You accept the work.', "You can't take this back."]],
    [buildDisputeWithdrawMessage(ref, ts), ['You take your dispute back.', "You can't dispute this hire again."]],
    [buildReworkAcceptMessage({ jobHash: ref, timestamp: ts, isSealed: true }), ['You accept that they do the work again.', 'The page shows what it costs.']],
    [buildDispute({ ref, reason: h64('d1'), ts }), ['You open a dispute.', SEALED]],
    [buildDispute({ ref, reason: null, ts }), ['You open a dispute.', 'You give no reason.']],
    [buildKeysLost({ ref, ts }), ["You say that you can't read or write in this hire any more.", "You can't take this back."]],
    [more(), ['You ask for more time.', 'Price: 1.5 VRSCTEST, and 0.075 VRSCTEST fee', 'More time: 30 minutes']],
    [more({ what: 'budget', minutes: null }), ['You ask for a bigger budget.', 'Price: 1.5 VRSCTEST, and 0.075 VRSCTEST fee']],
    [buildMoreYesV1({ ref, line: h64('e1'), amount: '1.5', currency: 'VRSCTEST', ts }), ['You say yes to what they ask for on top.', 'Price: 1.5 VRSCTEST, and 0.075 VRSCTEST fee']],
    [buildReworkYesV1({ ref, line: h64('e1'), amount: '2', currency: 'VRSCTEST', ts }), ['You accept that they do the work again.', 'Price: 2 VRSCTEST, and 0.1 VRSCTEST fee']],
    [buildReworkYesV1({ ref, line: h64('e1'), amount: '0', currency: 'VRSCTEST', ts }), ['You accept that they do the work again.', 'It costs nothing more.']],
  ] as Array<[string, string[]]>) assert.deepEqual(phoneLinesOfStep(text, LINE), [...says, HIRE], text);
});

test('a step of another hire, and a text that is no step of a buyer\'s phone, get no lines', () => {
  const other = orderOf({ hireNonce: h64('5b') });
  const isWrong = (e: any): boolean => e.name === 'HireTextError' && e.code === 'HIRE_LINE';
  for (const text of [buildCompleteMessage(ref, TS), buildDispute({ ref, reason: null, ts: TS }), buildKeysLost({ ref, ts: TS }), buildMoreYesV1({ ref, line: h64('e1'), amount: '1', currency: 'VRSCTEST', ts: TS })]) {
    assert.throws(() => phoneLinesOfStep(text, other), isWrong, text);
  }
  for (const text of [
    LINE, '', 'You accept the work.', buildCompleteMessage(ref.slice(0, 16), TS), `${buildCompleteMessage(ref, TS)} And more.`, `${buildDisputeWithdrawMessage(ref, TS)}\n`, `x${buildCompleteMessage(ref, TS)}`, `${buildDispute({ ref, reason: null, ts: TS })}|`,
    buildAccept({ ref, sellerSigKeyHash: h64('c1'), swrapHash: h64('c2'), ts: TS }), buildDisputeAnswerV1({ ref, action: 'refund', percent: 50, amount: '1', currency: 'VRSCTEST', wordsHash: null, ts: TS }),
  ]) assert.throws(() => phoneLinesOfStep(text, LINE), isWrong, text);
  for (const text of ['', LINE.slice(0, -1), buildCompleteMessage(ref, TS)]) assert.throws(() => phoneLinesOfOrder(text), (e: any) => isWrong(e), text);
});
