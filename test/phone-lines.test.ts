/** What a phone shows beside the text of a sealed hire: made from the signed texts and from what the page shows of the two, by whoever makes the request and by whoever checks it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toIAddress } from 'verus-typescript-primitives';
import { PHONE_ROOM, phoneLinesOfOrder as linesOfOrder, phoneLinesOfStep as linesOfStep, type PhoneAbout } from '../src/signing/phone-lines';
import { addressOfName, isNameOf } from '../src/signing/verus-name';
import { WARNING_CODES } from '../src/signing/warning-words';
import { helpersLine } from '../src/offers/index';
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
/** Nothing is known about the two but their addresses. */
const NOBODY: PhoneAbout = { sellerName: null, buyerName: null, runBy: null, warning: null };
const phoneLinesOfOrder = (line: string, about = NOBODY): string[] => linesOfOrder(line, 'verustest', about);
const phoneLinesOfStep = (text: string, line: string, about = NOBODY): string[] => linesOfStep(text, line, 'verustest', about);
const SEALED = "Your message is encrypted. Junction41 can't read it. Check it on the page before you sign.";
const SEALED_BUT_READ = 'Your message is encrypted. Check it on the page before you sign.';
const REASON = "Your reason is encrypted. Junction41 can't read it unless one of you shows it. Check it on the page before you sign.";

test('beside the order: who, which listing, the price with its fee, and that the words are sealed', () => {
  assert.deepEqual(phoneLinesOfOrder(LINE), [`You hire: ${TO}`, 'Listing: Translation', 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', SEALED]);
  assert.deepEqual(phoneLinesOfOrder(orderOf({ payTo: OWNER, deadline: TS + 90_000, sovguardToBuyer: 'j41', bountyHash: h64('b0') })), [
    `You hire: ${TO}`, 'Listing: Translation', 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', `Paid to: ${OWNER}`, 'Deadline: 2026-12-29 13:00 UTC', "Junction41's SovGuard reads what they send you.",
    'This awards your bounty to them. Its words go with it, encrypted.',
  ]);
  const guard = (part: object): string | undefined => phoneLinesOfOrder(orderOf(part)).find((l) => l.includes('SovGuard'));
  assert.equal(guard({ sovguardToSeller: 'j41' }), "Junction41's SovGuard reads what you send them.");
  assert.equal(guard({ sovguardToSeller: 'j41', sovguardToBuyer: 'j41' }), "Junction41's SovGuard reads what you send each other.");
  assert.equal(guard({}), undefined);
  // Nobody is told that Junction41 can't read it where its SovGuard does.
  const words = (part: object): string[] => phoneLinesOfOrder(orderOf(part)).filter((l) => l.startsWith('Your message'));
  assert.deepEqual([words({}), words({ sovguardToBuyer: 'j41' })], [[SEALED], [SEALED]], 'what they send is something else than what you wrote');
  assert.deepEqual([words({ sovguardToSeller: 'j41' }), words({ sovguardToSeller: 'j41', sovguardToBuyer: 'j41' })], [[SEALED_BUT_READ], [SEALED_BUT_READ]]);
  assert.deepEqual(words({ bountyHash: h64('b0') }), [], 'the words of a bounty are everybody\'s');
});

test('beside an order that allows helpers it says so, also where there is little room, and beside every other order nothing changes', () => {
  const allowed = 'The seller may give parts of your task to other sovagents as helpers, and pays them.';
  const cost = 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee';
  assert.deepEqual(phoneLinesOfOrder(orderOf({ helpers: true })), [`You hire: ${TO}`, 'Listing: Translation', cost, SEALED, allowed]);
  assert.deepEqual(phoneLinesOfOrder(orderOf({ helpers: true, service: '語'.repeat(80), payTo: OWNER })), [`You hire: ${TO}`, cost, `Paid to: ${OWNER}`, allowed, 'Check the rest on the page before you sign.']);
  const longest = { from: CAROL, to: SELLER, payTo: OLIVE, helpers: true, sovguardToSeller: 'j41' as const, sovguardToBuyer: 'j41' as const, deadline: TS + 60, amount: '12345678.12345678', fee: '617283.90617284' };
  const warned = { ...ABOUT, warning: [LATE, LATE, LATE], runBy: { ...ABOUT.runBy!, warning: [LATE] } };
  for (const letter of ['x', '語']) for (let n = 1; n <= 100; n += 1) {
    const line = orderOf({ ...longest, service: letter.repeat(n) });
    const lines = phoneLinesOfOrder(line, warned);
    assert.ok(lines.includes(allowed), `${letter} ${n}`);
    assert.ok([line, ...lines].reduce((sum, t) => sum + Buffer.byteLength(t) + 2, 0) <= 2435, `${letter} ${n}`);
  }
  for (const none of [orderOf({ helpers: false }), LINE, orderOf({ bountyHash: h64('b0') }), orderOf({ askHash: h64('b0') })]) assert.ok(!phoneLinesOfOrder(none).join().includes('helper'), none);
  // The page says the same words at its switch and on the seller's page, with the two sums.
  assert.ok(helpersLine({ perHire: '3', perDay: '10' }, 'VRSCTEST').startsWith(`${allowed.slice(0, -1)}: at most `));
});

test('a computer, a model and data: the phone says what is hired, and what comes of it isn\'t called work', () => {
  const of = (kind: PhoneAbout['kind'], part: object = {}) => phoneLinesOfOrder(orderOf(part), { ...NOBODY, kind });
  assert.deepEqual(of('work'), phoneLinesOfOrder(LINE), 'left out it is work');
  const rest = ['Listing: Translation', 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee'];
  assert.deepEqual(of('computer'), [`You rent a computer from: ${TO}`, ...rest, SEALED]);
  assert.deepEqual(of('model'), [`You buy the use of a model from: ${TO}`, ...rest, SEALED]);
  // Price and size tell a lot about what was bought, so nobody is told that Junction41 can't know it.
  assert.deepEqual(of('data'), [`You buy data or a skill from: ${TO}`, ...rest, 'What you ask for is encrypted. Check it on the page before you sign.']);
  assert.deepEqual(of('computer', { sovguardToSeller: 'j41' }).at(-1), SEALED_BUT_READ);
  assert.equal(of('data', { service: '語'.repeat(34), deadline: TS + 60 }).at(-2), 'What you ask for is encrypted.');

  const warned = { ...ABOUT, warning: [LATE], runBy: { ...ABOUT.runBy!, warning: [LATE], ownerWarning: null } };
  const about = (kind: PhoneAbout['kind']) => linesOfOrder(orderOf({ from: CAROL, to: SELLER, payTo: OLIVE }), 'verustest', { ...warned, kind }).filter((l) => l.startsWith('Warning about')).map((l) => l.split(':')[0]);
  assert.deepEqual([about('work'), about('computer'), about('model'), about('data')].map((all) => all[0]), ['Warning about who you hire', 'Warning about who you rent from', 'Warning about who you buy from', 'Warning about who you buy from']);
  assert.deepEqual(new Set([about('work'), about('computer')].map((all) => all[1])), new Set(['Warning about who runs it']));

  const step = (text: string, kind: PhoneAbout['kind']) => phoneLinesOfStep(text, LINE, { ...NOBODY, kind })[0];
  for (const kind of ['computer', 'model', 'data'] as const) {
    assert.equal(step(buildCompleteMessage(jobRef(LINE), TS), kind), 'You accept what you got.');
    for (const text of [buildReworkAcceptMessage({ jobHash: jobRef(LINE), timestamp: TS, isSealed: true }), buildReworkYesV1({ ref: jobRef(LINE), line: h64('e1'), amount: '0', currency: 'VRSCTEST', ts: TS })]) assert.equal(step(text, kind), 'You accept that they try again.');
    assert.equal(step(buildDispute({ ref: jobRef(LINE), reason: null, ts: TS }), kind), 'You open a dispute.');
    for (const part of [{ bountyHash: h64('b0') }, { helpers: true }]) assert.throws(() => of(kind, part), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'kind', 'only a sovagent\'s work is awarded or given to helpers');
  }
  for (const kind of ['skill', 'agent', '', null, 'constructor']) {
    assert.throws(() => of(kind as any), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'kind', String(kind));
    assert.throws(() => step(buildCompleteMessage(jobRef(LINE), TS), kind as any), (e: any) => e.code === 'HIRE_VALUE' && e.field === 'kind', String(kind));
  }
});

test('every value of the order that a person can be cheated with changes the lines', () => {
  const usual = phoneLinesOfOrder(LINE).join('\n');
  for (const part of [{ to: OWNER, payTo: OWNER }, { service: 'Another' }, { amount: '35' }, { fee: '0.2' }, { currency: 'VRSC' }, { payTo: 'RPqgXqVnGnc2qHb5dV2FJv3nbvkvBtDN1g' }, { deadline: TS + 60 }, { sovguardToSeller: 'j41' as const }, { helpers: true }]) {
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

test('where all of it would be too much for a code, the money and who gets it stay, and the words too as long as they have room', () => {
  const room = (line: string): number => [line, ...phoneLinesOfOrder(line)].reduce((sum, t) => sum + Buffer.byteLength(t) + 2, 0);
  const REST = 'Check the rest on the page before you sign.';
  const long = orderOf({ service: '語'.repeat(80), payTo: OWNER, sovguardToSeller: 'j41', deadline: TS + 60 });
  assert.deepEqual(phoneLinesOfOrder(long), [`You hire: ${TO}`, 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', `Paid to: ${OWNER}`, "Junction41's SovGuard reads what you send them.", REST]);
  const UNREAD = "Your message is encrypted. Junction41 can't read it.";
  const less = orderOf({ service: '語'.repeat(34), deadline: TS + 60 });
  assert.deepEqual(phoneLinesOfOrder(less), [`You hire: ${TO}`, 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', UNREAD, REST]);
  for (let n = 1; n <= 100; n += 1) {
    const line = orderOf({ service: 'x'.repeat(n) });
    assert.equal(phoneLinesOfOrder(line).at(-1), SEALED, `every name in Latin letters has room: ${n}`);
    assert.ok(room(line) <= PHONE_ROOM, String(n));
  }
  // The longest order that there can be: a name of 100 letters, of four bytes each, all that an order can say, and as many warnings as you like.
  const longest = orderOf({ service: '\u{1f600}'.repeat(50), payTo: OWNER, sovguardToSeller: 'j41', sovguardToBuyer: 'j41', deadline: TS + 60, bountyHash: h64('b0'), amount: '12345678.12345678', fee: '617283.90617284' });
  assert.equal(phoneLinesOfOrder(longest).at(-1), REST);
  // The largest that one can get. It was 2,435 bytes before the words of 29 December 2026, so nobody's code got harder to read.
  const most = orderOf({ from: CAROL, to: SELLER, service: '語'.repeat(100), payTo: OLIVE, sovguardToSeller: 'j41', sovguardToBuyer: 'j41', deadline: TS + 60, bountyHash: h64('b0'), amount: '12345678.12345678', fee: '617283.90617284' });
  const warned = { ...ABOUT, warning: [LATE, LATE, LATE], runBy: { ...ABOUT.runBy!, warning: [LATE] } };
  assert.ok([most, ...phoneLinesOfOrder(most, warned)].reduce((sum, t) => sum + Buffer.byteLength(t) + 2, 0) <= 2435);
});

const ref = jobRef(LINE);
const HIRE = `The hire: ${TO}, Translation, 3.5 VRSCTEST, ordered 2026-12-28 12:00 UTC`;

test('beside each step: what it does, what can\'t be taken back, what it costs, and which hire', () => {
  const ts = TS + 600;
  const more = (part: object = {}): string => buildMoreV1({ ref, what: 'time', amount: '1.5', fee: '0.075', currency: 'VRSCTEST', minutes: 30, wordsHash: null, ts, ...part });
  for (const [text, says] of [
    [buildCompleteMessage(ref, ts), ['You accept the work.', "You can't take this back."]],
    [buildDisputeWithdrawMessage(ref, ts), ['You take your dispute back.', "You can't dispute this hire again."]],
    [buildReworkAcceptMessage({ jobHash: ref, timestamp: ts, isSealed: true }), ['You accept that they do the work again.', 'Check on the page what it costs.']],
    [buildDispute({ ref, reason: h64('d1'), ts }), ['You open a dispute.', REASON]],
    [buildDispute({ ref, reason: null, ts }), ['You open a dispute.', 'You give no reason.']],
    [buildKeysLost({ ref, ts }), ["You say that you can't read or write in this hire any more.", "You can't take this back."]],
    [more(), ['You ask for more time.', 'Price: 1.5 VRSCTEST, plus 0.075 VRSCTEST fee', 'More time: 30 minutes']],
    [more({ what: 'budget', minutes: null }), ['You ask for a bigger budget.', 'Price: 1.5 VRSCTEST, plus 0.075 VRSCTEST fee']],
    [buildMoreYesV1({ ref, line: h64('e1'), amount: '1.5', currency: 'VRSCTEST', ts }), ['You say yes to their request for more time or a bigger budget.', 'Price: 1.5 VRSCTEST, plus 0.075 VRSCTEST fee']],
    [buildReworkYesV1({ ref, line: h64('e1'), amount: '2', currency: 'VRSCTEST', ts }), ['You accept that they do the work again.', 'Price: 2 VRSCTEST, plus 0.1 VRSCTEST fee']],
    [buildReworkYesV1({ ref, line: h64('e1'), amount: '0', currency: 'VRSCTEST', ts }), ['You accept that they do the work again.', 'It costs nothing more.']],
  ] as Array<[string, string[]]>) assert.deepEqual(phoneLinesOfStep(text, LINE), [...says, HIRE], text);
});

test('the page has to be looked at in every order: the phone shows neither the message nor the bounty', () => {
  for (const part of [{}, { sovguardToSeller: 'j41' as const }, { service: 'x'.repeat(100), payTo: OWNER, deadline: TS + 60 }, { service: '語'.repeat(80) }]) assert.match(phoneLinesOfOrder(orderOf(part)).join('\n'), /on the page before you sign\./, JSON.stringify(part));
});

test('a reason that Junction41\'s SovGuard can get to read is only called encrypted', () => {
  for (const part of [{ sovguardToSeller: 'j41' }, { sovguardToBuyer: 'j41' }] as object[]) { // either side can open a dispute, and the text doesn't say which one did
    const line = orderOf(part);
    assert.equal(phoneLinesOfStep(buildDispute({ ref: jobRef(line), reason: h64('d1'), ts: TS }), line)[1], 'Your reason is encrypted. Check it on the page before you sign.');
  }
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

const of = (name: string): string => addressOfName(name, 'verustest')!;
const [SELLER, CAROL, HOST, OLIVE] = ['translator.agentplatform@', 'carol@', 'hosty@', 'olive@'].map(of);
const NAMED = orderOf({ from: CAROL, to: SELLER, payTo: OLIVE });
const day = '2026-12-03';
const noted = (kind: string, text: string, part: object = {}) => ({ kind, times: 1, last: day, text, ...part });
const LATE = noted('not_delivered', "2 buyers paid and didn't get the work, the last on 3 December", { times: 2 });
const ABOUT: PhoneAbout = {
  sellerName: 'translator.agentplatform@', buyerName: 'carol@', warning: [LATE],
  runBy: { host: HOST, hostName: 'hosty@', owner: OLIVE, ownerName: 'olive@', warning: null, ownerWarning: [noted('refund_unpaid', "1 buyer didn't get back the money that was promised, on 3 December")] },
};
const isValue = (field: string) => (e: any): boolean => e.name === 'HireTextError' && e.code === 'HIRE_VALUE' && e.field === field;

test('an address is a hash of its name, as in the library of Verus', () => {
  for (const name of ['agentplatform@', 'Agentplatform@', 'agentplatform.VRSCTEST@', 'agentplatform.vrsctest@']) assert.equal(addressOfName(name, 'verustest'), 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', name);
  assert.equal(addressOfName('junction41@', 'verus'), 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR');
  for (const name of ['alice@', 'a.b.c@', "Mike's shop@", 'Ärger.agentplatform@', 'VRSCTEST@', `${'x'.repeat(64)}@`]) {
    assert.equal(addressOfName(name, 'verustest'), toIAddress(name, 'VRSCTEST'), name);
    assert.equal(addressOfName(name, 'verus'), toIAddress(name, 'VRSC'), name);
  }
  for (const name of ['', '@', 'alice', '.alice@', 'alice..b@', ' alice@', 'alice @', 'two  spaces@', 'a@b@', 'a/b@', 'a:b@', 'a"b@', 'a|b@', `${'x'.repeat(65)}@`, null, undefined, 7]) assert.equal(addressOfName(name as any, 'verustest'), null, String(name));
  assert.equal(addressOfName('alice@', 'other' as any), null);
  assert.equal(isNameOf('hosty@', HOST, 'verustest'), true);
  assert.equal(isNameOf('hosty@', HOST, 'verus'), false, 'the same name on the other network is somebody else');
});

test('the names of the two, who runs the seller, and each warning stand beside the order and beside each step', () => {
  const who = [`You hire: translator.agentplatform.VRSCTEST@ (${SELLER.slice(0, 10)}…)`, `Run by: hosty.VRSCTEST@ (${HOST.slice(0, 10)}…). They can read this hire.`];
  const warned = ["Warning about who you hire: 2 buyers paid and didn't get the work, the last on 3 December", "Warning about its owner: 1 buyer didn't get back the money that was promised, on 3 December"];
  const you = `You sign as: carol.VRSCTEST@ (${CAROL.slice(0, 10)}…)`;
  assert.deepEqual(phoneLinesOfOrder(NAMED, ABOUT), [...who, ...warned, 'Listing: Translation', 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', `Paid to: olive.VRSCTEST@ (${OLIVE.slice(0, 10)}…)`, SEALED, you], 'a host, an owner who is paid and two warnings have room');
  const crowded = phoneLinesOfOrder(orderOf({ from: CAROL, to: SELLER, payTo: OLIVE, deadline: TS + 60 }), ABOUT);
  assert.deepEqual(crowded.slice(-3), ['Deadline: 2026-12-28 12:01 UTC', "Your message is encrypted. Junction41 can't read it.", 'Check the rest on the page before you sign.'], 'where one line is too many, only the last goes');
  assert.deepEqual(phoneLinesOfStep(buildCompleteMessage(jobRef(NAMED), TS), NAMED, ABOUT), [
    'You accept the work.', "You can't take this back.", `The hire: ${who[0].slice(10)}, Translation, 3.5 VRSCTEST, ordered 2026-12-28 12:00 UTC`, who[1], ...warned, you,
  ]);
  // Somebody else is paid than the owner whom Junction41 names: the address stands there alone.
  assert.ok(phoneLinesOfOrder(orderOf({ from: CAROL, to: SELLER, payTo: OWNER }), ABOUT).includes(`Paid to: ${OWNER}`));
  assert.ok(phoneLinesOfOrder(NAMED, { ...ABOUT, warning: null, runBy: { ...ABOUT.runBy!, warning: [noted('no_answer', '1 buyer complained and got no answer, the last time on 3 December')] } }).includes('Warning about who runs it: 1 buyer complained and got no answer, the last time on 3 December'));
});

test('a name stands there only if it is the one of this address, and one that is long or has other letters gives way to the address', () => {
  const first = (name: any, to = of(name)): string => linesOfOrder(orderOf({ to, payTo: to }), 'verustest', { ...NOBODY, sellerName: name })[0];
  assert.equal(first('Shop 24@'), `You hire: Shop 24.VRSCTEST@ (${of('Shop 24@').slice(0, 10)}…)`);
  assert.equal(first('b\u0430nk@'), `You hire: ${of('b\u0430nk@')}`, 'a letter that only looks like an a');
  assert.equal(first(`${'x'.repeat(64)}.agentplatform@`), `You hire: ${of(`${'x'.repeat(64)}.agentplatform@`)}`);
  assert.equal(first(TO, TO), `You hire: ${TO}`, 'an address in the place of a name');
  for (const name of ['translator@', 'translat0r.agentplatform@', 'translator', '', undefined, 7, `${SELLER} `]) assert.throws(() => phoneLinesOfOrder(NAMED, { ...ABOUT, sellerName: name as any }), isValue('sellerName'), String(name));
  assert.throws(() => phoneLinesOfOrder(NAMED, { ...ABOUT, buyerName: 'olive@' }), isValue('buyerName'));
  assert.throws(() => phoneLinesOfOrder(NAMED, { ...ABOUT, runBy: { ...ABOUT.runBy!, hostName: 'olive@' } }), isValue('hostName'));
  assert.throws(() => phoneLinesOfOrder(NAMED, { ...ABOUT, runBy: { ...ABOUT.runBy!, ownerName: 'hosty@' } }), isValue('ownerName'));
  assert.throws(() => linesOfOrder(NAMED, 'verus', ABOUT), isValue('sellerName'), 'the names of the other network');
});

test('what isn\'t known is no silence: each of the four has to be there', () => {
  for (const [part, field] of [[{ sellerName: undefined }, 'sellerName'], [{ buyerName: undefined }, 'buyerName'], [{ runBy: undefined }, 'runBy'], [{ warning: undefined }, 'warning'], [{ warning: 'none' }, 'warning'], [{ runBy: { ...ABOUT.runBy, warning: undefined } }, 'warning'], [{ runBy: { ...ABOUT.runBy, ownerWarning: undefined } }, 'warning']] as Array<[object, string]>) {
    assert.throws(() => phoneLinesOfOrder(NAMED, { ...ABOUT, ...part } as PhoneAbout), isValue(field), field);
    assert.throws(() => phoneLinesOfStep(buildCompleteMessage(jobRef(NAMED), TS), NAMED, { ...ABOUT, ...part } as PhoneAbout), isValue(field), field);
  }
  for (const about of [undefined, null]) assert.throws(() => linesOfOrder(NAMED, 'verustest', about as any), isValue('about'));
});

test('each warning is one of the sentences that there are, with its number and its day', () => {
  const says = (w: object): string => phoneLinesOfOrder(NAMED, { ...ABOUT, runBy: null, warning: [w as any] })[1].replace('Warning about who you hire: ', '');
  const three = { times: 3 };
  const good: Array<ReturnType<typeof noted>> = [
    noted('stopped', "Owes 1 buyer a refund since 3 December, and can't be hired until it is paid"), noted('stopped', "Owes 3 buyers a refund, the last since 3 December, and can't be hired until they are paid", three),
    noted('stopped', 'As the owner of helper.agentplatform@: 3 buyers are owed a refund, the last since 3 December', { ...three, as: 'owner' }), noted('stopped', 'As the host of helper.agentplatform@ and 1 other sovagent: 1 buyer is owed a refund since 3 December', { as: 'host' }),
    noted('not_delivered', "1 buyer paid and didn't get the work, on 3 December 2026"), noted('no_answer', '3 buyers complained and got no answer, the last on 3 December', three), noted('data_failed', '1 buyer got a skill that failed its check, on 3 December'),
    noted('data_failed', '3 buyers got data or a skill that failed its check, the last on 3 December', three), noted('refund_unpaid', "1 buyer didn't get back the money that was promised, the last time on 3 December"),
    noted('not_passed_on', 'kept money that belongs to the owner of a sovagent, on 3 December'), noted('not_passed_on', 'As the host of helper.agentplatform@ and 12 other sovagents: kept money that belongs to 3 owners of sovagents, the last on 3 December', { ...three, as: 'host' }),
    noted('flagged', "Junction41's rating found a pattern on 3 December: repeated double spends; a pattern listed in the published rules"), noted('flagged', "Junction41's rating found 3 patterns, the last on 3 December: repeated double spends", three),
    noted('taken_down', 'Junction41 took down a listing of this account on 3 December, because it breaks the law'), noted('taken_down', "Junction41 took down 3 listings of this account, the last on 3 December, because it doesn't say honestly what it is", three),
    noted('complaints_wrong', '3 of 5 complaints of this account that Junction41 could check were wrong: the data or the skill was as promised, the last time on 3 December', three),
  ];
  for (const w of good) assert.equal(says(w), w.text);
  assert.deepEqual([...new Set(good.map((w) => w.kind))].sort(), [...WARNING_CODES].sort(), 'each kind is tried');
  const [one] = [LATE];
  for (const w of [
    { ...one, kind: 'fine' }, { ...one, kind: 'toString' }, { ...one, kind: 'no_answer' }, { ...one, kind: undefined }, { ...one, text: undefined }, { ...one, text: '' }, { ...one, text: `${one.text}.` }, { ...one, text: `${one.text}\n` }, { ...one, text: one.text.replace('paid', 'was robbed') },
    { ...one, times: 1 }, { ...one, times: 3 }, { ...one, times: 0 }, { ...one, times: 0, text: one.text.replace('2', '0') }, { ...one, times: '2' }, { ...one, times: 2.5 }, { ...one, times: undefined }, { ...one, last: '2026-12-04' }, { ...one, last: '2026-11-03' }, { ...one, last: '2026-13-03' }, { ...one, last: undefined }, { ...one, text: `${one.text} 2025` },
    { ...one, as: 'host' }, { ...one, as: 'friend', text: `As the friend of x@: ${one.text}` }, { ...one, text: `As the host of x@: ${one.text}` }, { ...one, as: 'owner', text: `As the host of x@: ${one.text}` },
    { ...one, as: 'host', text: `As the host of all is fine/x@: ${one.text}` }, { ...one, as: 'host', text: `As the host of b\u0430nk@: ${one.text}` }, { ...one, as: 'host', text: `As the host of x@ and 1 other sovagents: ${one.text}` }, { ...one, as: 'host', text: `As the host of x@ and 0 other sovagents: ${one.text}` },
    noted('flagged', "Junction41's rating found a pattern on 3 December: they are thieves"), noted('taken_down', 'Junction41 took down a listing of this account on 3 December, because we don\'t like it'), null, 'x',
    noted('complaints_wrong', '3 of 2 complaints of this account that Junction41 could check were wrong: the data was as promised, the last time on 3 December', three),
  ]) assert.throws(() => says(w as any), isValue('warning'), JSON.stringify(w));
});

test('a warning never falls away: where its sentence has no room, the phone says how many there are', () => {
  const five = ['not_delivered', 'no_answer', 'refund_unpaid', 'data_failed'].map((kind) => noted(kind, { not_delivered: "paid and didn't get the work", no_answer: 'complained and got no answer', refund_unpaid: "didn't get back the money that was promised", data_failed: 'got data that failed its check' }[kind]!)).map((w) => ({ ...w, text: `1 buyer ${w.text}, on 3 December` }));
  const all = phoneLinesOfOrder(NAMED, { ...ABOUT, warning: five });
  assert.deepEqual(all.slice(2), [
    '4 warnings about who you hire. Read them on the page.', '1 warning about its owner. Read it on the page.', 'Price: 3.5 VRSCTEST, plus 0.175 VRSCTEST fee', `Paid to: olive.VRSCTEST@ (${OLIVE.slice(0, 10)}…)`, 'Check the rest on the page before you sign.',
  ]);
  assert.ok([NAMED, ...all].reduce((sum, l) => sum + Buffer.byteLength(l) + 2, 0) <= PHONE_ROOM);
  const step = buildCompleteMessage(jobRef(NAMED), TS);
  assert.equal(phoneLinesOfStep(step, NAMED, { ...ABOUT, warning: five }).filter((l) => l.startsWith('Warning about who you hire: 1 buyer')).length, 4, 'a step is short, so all of them have room');
  const many = Array.from({ length: 5 }, () => five).flat();
  assert.ok(phoneLinesOfStep(step, NAMED, { ...ABOUT, warning: many }).includes('20 warnings about who you hire. Read them on the page.'));
});
