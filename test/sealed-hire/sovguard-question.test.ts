/** The question and the answer: one sealed whole each, and what SovGuard's half does with them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openAnswer } from '../../src/sealed-hire/sovguard/answer';
import { filledContent, sealPiece, SOVGUARD_PIECE, wordsBytes } from '../../src/sealed-hire/sovguard/content';
import { QUESTION_MAX, SOVGUARD_BODY_MAX, SOVGUARD_FILE_MAX, sealQuestion, type SovguardQuestion } from '../../src/sealed-hire/sovguard/question';
import { askHash, loadSovguardKeys, openAsk, type SovguardKeys } from '../../src/sealed-hire/sovguard/server';
import { changed, h64, refused } from './helper';
import { DAY, GUARD_ID, NOW, OWNER, sealingKey, signingKey, STRANGER } from './sovguard-helper';

const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const RULES = h64('ab');
const WORDS = ['Bitte bis morgen.'];
const PASS = 'pass-that-nobody-looks-into';

const owner = { identity: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1, network: 'verustest' as const };
let made: Promise<{ keys: SovguardKeys; kept: any }> | null = null;
const guard = () => (made ??= (async () => {
  const signing = signingKey('sig', NOW - DAY);
  const kept = { signing: [signing], sealing: [await sealingKey('kem', signing, NOW - DAY)] };
  return { keys: await loadSovguardKeys(kept, owner, NOW), kept };
})());

const RULES_OF = { mode: 'user_chat', canaries: ['blue heron'], exceptions: ['https://example.com/logo.png'], pass: PASS } as const;
const about = (content: Uint8Array) => ({ hash: sha(content), size: content.length });
const question = (over: Partial<SovguardQuestion> = {}): SovguardQuestion => ({ what: 'message', file: null, ...about(wordsBytes(WORDS)), ...RULES_OF, ...over });
/** Content as it goes out in pieces: filled up with zeros. */
function cutUp(content: Uint8Array): Buffer[] {
  const all = Buffer.concat([content, Buffer.alloc(filledContent(content.length) - content.length)]);
  return Array.from({ length: Math.ceil(all.length / SOVGUARD_PIECE) }, (_, n) => all.subarray(n * SOVGUARD_PIECE, (n + 1) * SOVGUARD_PIECE));
}
async function askedAbout(content: Uint8Array, over: Partial<SovguardQuestion> = {}) {
  const { keys } = await guard();
  const q = await sealQuestion(question({ ...about(content), ...over }), keys.newest);
  const cut = cutUp(content);
  const body = (n: number, bytes: Uint8Array = cut[n], as = n) => ({ question: q.question, piece: n, sealed: Buffer.from(sealPiece(q.keys, as, bytes)).toString('base64url') });
  return { keys, q, cut, body };
}
async function asked(over: Partial<SovguardQuestion> = {}, words: readonly string[] = WORDS) {
  const { body, ...rest } = await askedAbout(wordsBytes(words), over);
  return { ...rest, body: body(0) };
}
const askedFile = (content: Uint8Array) => askedAbout(content, { what: 'file', file: { name: 'notes.txt', type: 'text/plain' } });
const gone = (code: string) => (e: any) => {
  assert.equal(e?.name, 'SovguardRefusal', String(e?.stack ?? e));
  assert.deepEqual([e.code, e.body], [code, { error: code }]);
  assert.ok(e.status >= 400 && e.status < 500);
  return true;
};

test('words, as SovGuard sees them: the words, the rules and the pass, and nothing about who asks', async () => {
  const { keys, body } = await asked();
  const a = await openAsk(body, keys);
  assert.deepEqual([a.what, a.words, a.mode, a.canaries, a.exceptions, a.pass, a.file], ['message', null, 'user_chat', ['blue heron'], ['https://example.com/logo.png'], PASS, null]);
  assert.equal(a.hash, sha(body.question));
  assert.equal(askHash(body), a.hash);
  assert.deepEqual([a.take(body).last, a.words], [true, WORDS]);
});

test('several texts of one message, letters of all kinds, an empty one, and a long one', async () => {
  for (const [what, words] of [['order', ['Und Bilder.', '4 × 0.5']], ['delivery', ['', '"\\\n\u0000 秘密 🜁 \ud800']], ['message', ['x'.repeat(200_000)]]] as const) {
    const { keys, body } = await asked({ what }, words);
    const a = await openAsk(body, keys);
    a.take(body);
    assert.deepEqual([a.what, a.words], [what, words]);
  }
});

test('from outside: which key it is for, and the size steps; no text, no hash of it, no pass', async () => {
  const { keys, q, body } = await asked();
  const o = JSON.parse(q.question);
  assert.deepEqual(Object.keys(o), ['h', 'w', 'n', 'c']);
  assert.deepEqual(o.h, { v: 1, suite: 'j41-seal-v2', key: Buffer.from(keys.newest.keyId).toString('hex') });
  assert.equal(Buffer.from(o.c, 'base64url').length, 1024 + 16);
  const flat = [JSON.stringify(body), Buffer.from(body.sealed, 'base64url').toString('latin1'), Buffer.from(o.c, 'base64url').toString('latin1'), Buffer.from(o.w, 'base64url').toString('latin1')].join('\n');
  for (const s of [PASS, 'heron', 'example.com', 'user_chat', 'morgen', sha(wordsBytes(WORDS))]) assert.ok(!flat.includes(s), s);
  // Another question of the same kind has the same size, however long its words are.
  const { q: longer, body: more } = await asked({ canaries: ['a'.repeat(100)], pass: 'b'.repeat(200) }, ['c'.repeat(250)]);
  assert.equal(longer.question.length, q.question.length);
  assert.equal(more.sealed.length, body.sealed.length);
  // The steps of the other sealed things: of texts up to 16 KB, then of files.
  assert.deepEqual([0, 256, 257, 4096, 16_384, 16_385, 40_000, 1_048_576, 1_048_577, 2_500_000].map(filledContent), [256, 256, 1024, 4096, 16_384, 32_768, 65_536, 1_048_576, 2_097_152, 3_145_728]);
});

test('each question is new, although it asks the same', async () => {
  const [a, b] = [await asked(), await asked()];
  assert.notEqual(a.q.question, b.q.question);
  assert.notDeepEqual(a.q.keys.answer, b.q.keys.answer);
});

test('whoever stands in between can change nothing: no exception added, no part swapped', async () => {
  const { keys, q, body } = await asked();
  const o = JSON.parse(q.question);
  const { q: q2 } = await asked({ exceptions: [] });
  const p = JSON.parse(q2.question);
  const put = (x: any) => ({ ...body, question: JSON.stringify(x) });
  for (const bad of [{ ...o, c: changed(o.c, 40) }, { ...o, n: changed(o.n, 3) }, { ...o, w: changed(o.w, 1500) }, { ...o, w: p.w }, { ...o, c: p.c, n: p.n }]) await assert.rejects(openAsk(put(bad), keys), gone('form'));
  await assert.rejects(openAsk(put({ ...o, h: { ...o.h, key: h64('0') } }), keys), gone('key'));
  await assert.rejects(openAsk(put({ ...o, h: { ...o.h, v: 2 } }), keys), gone('version'));
  await assert.rejects(openAsk(put({ ...o, h: { ...o.h, suite: 'other' } }), keys), gone('version'));
});

test('other content under the same question is refused, and the right one can still come', async () => {
  const { keys, q, body, cut } = await askedAbout(wordsBytes(WORDS));
  const other = await askedAbout(wordsBytes(['Something else.']));
  const a = await openAsk(body(0), keys);
  const no = (sealed: string) => assert.throws(() => a.take({ ...body(0), sealed }), gone('form'));
  no(other.body(0).sealed);
  no(changed(body(0).sealed, 5));
  no('');
  no(Buffer.from(cut[0]).toString('base64url'));
  no(body(0, Buffer.alloc(1024)).sealed);
  assert.equal(a.words, null);
  assert.equal(a.take(body(0)).last, true);
  // Even whoever has the question's keys can't pass off other words as the ones that it names, and no form but the one.
  const evil = Buffer.from(cut[0]);
  evil.write('["Bitte bis gestern"]');
  for (const [content, over] of [
    [evil, {}], [Buffer.concat([wordsBytes(WORDS), Buffer.from('x'), Buffer.alloc(235)]), {}],
    ...['{}', '[]', '[5]', 'x', ' ["a"]', JSON.stringify(Array(21).fill('a'))].map((t) => [cutUp(Buffer.from(t))[0], about(Buffer.from(t))]),
  ] as Array<[Buffer, any]>) {
    const { q: bad } = await asked(over);
    const b = { question: bad.question, piece: 0, sealed: Buffer.from(sealPiece(bad.keys, 0, content)).toString('base64url') };
    const x = await openAsk(b, keys);
    assert.throws(() => x.take(b), gone('form'), content.toString().slice(0, 30));
    assert.equal(x.words, null);
    assert.throws(() => x.answer(verdict), refused('HIRE_VALUE', 'result'));
  }
  assert.ok(q);
});

test('an unknown field, version, kind or mode is refused, and so is what is too large', async () => {
  const { keys, body } = await asked();
  const o = JSON.parse(body.question);
  for (const bad of [
    null, [], 'x', {}, { question: body.question }, { ...body, more: 1 }, { ...body, sealed: 5 }, { ...body, question: null }, { ...body, question: `${body.question} ` }, { ...body, question: JSON.stringify({ ...o, x: 1 }) },
    { ...body, question: 'x'.repeat(QUESTION_MAX + 1) }, { ...body, piece: -1 }, { ...body, piece: '0' }, { ...body, piece: 0.5 }, { question: body.question, sealed: body.sealed },
  ]) await assert.rejects(openAsk(bad, keys), gone('form'), JSON.stringify(bad)?.slice(0, 60));
  assert.ok(body.question.length <= QUESTION_MAX);
  // Refused before anything of it is hashed or read.
  for (const long of [{ ...body, question: 'x'.repeat(QUESTION_MAX + 1) }, { ...body, sealed: 'x'.repeat(SOVGUARD_BODY_MAX) }]) assert.throws(() => askHash(long), gone('form'));

  // The asking side makes none of these, so they are sealed here past its checks.
  const { sealAsQuestion } = await import('../../src/sealed-hire/sovguard/question');
  const good = { v: 1, what: 'message', ...about(wordsBytes(WORDS)), file: null, mode: 'user_chat', canaries: [], exceptions: [], pass: null, nonce: h64('cd') };
  const put = async (x: any) => ({ question: (await sealAsQuestion(typeof x === 'string' ? x : JSON.stringify(x), keys.newest)).question, piece: 0, sealed: '' });
  await openAsk(await put(good), keys);
  const { pass, ...without } = good;
  for (const bad of [
    'no json', { ...good, who: 'i7x' }, without, { ...good, v: 2 }, { ...good, what: 'contract' }, { ...good, mode: 'anything' }, { ...good, canaries: 'x' }, { ...good, canaries: [''] }, { ...good, canaries: Array(21).fill('x') },
    { ...good, canaries: ['x'.repeat(201)] }, { ...good, exceptions: Array(51).fill('x') }, { ...good, exceptions: ['x'.repeat(501)] }, { ...good, exceptions: [5] }, { ...good, pass: '' }, { ...good, pass: 'x'.repeat(2049) }, { ...good, nonce: 'x' },
    { ...good, hash: 'x' }, { ...good, size: -1 }, { ...good, size: 1.5 }, { ...good, size: SOVGUARD_PIECE + 1 }, { ...good, file: { name: 'a', type: 'b' } }, { ...good, what: 'file' }, { ...good, what: 'file', file: { name: '', type: 'b' } },
    { ...good, what: 'file', file: { name: 'a', type: 'b', more: 1 } }, { ...good, what: 'file', file: { name: 'a', type: 'b' }, size: SOVGUARD_FILE_MAX + 1 }, `${JSON.stringify(good)} `,
  ]) await assert.rejects(openAsk(await put(bad), keys), gone('form'), JSON.stringify(bad).slice(-60));
});

test('the asking side refuses the same values before it seals', async () => {
  const { keys } = await guard();
  for (const bad of [{ what: 'contract' }, { mode: 'x' }, { mode: undefined }, { canaries: [''] }, { exceptions: ['x'.repeat(501)] }, { pass: '' }, { pass: 5 }, { hash: 'x' }, { size: -1 }, { size: SOVGUARD_PIECE + 1 }, { file: { name: 'a', type: 'b' } }, { what: 'file' }, { what: 'file', file: { name: 'x'.repeat(256), type: 'b' } }, { what: 'file', file: { name: 'a', type: 'b'.repeat(101) } }, { sealed: 'x' }]) {
    await assert.rejects(sealQuestion(question(bad as any), keys.newest), refused('HIRE_VALUE', undefined, [PASS]), JSON.stringify(bad));
  }
  // All limits at once don't fit into one sealed text.
  await assert.rejects(sealQuestion(question({ exceptions: Array(50).fill('x'.repeat(500)) }), keys.newest), refused('HIRE_VALUE', 'exceptions'));
});

const verdict = { result: 'passed', code: 'checked', rules: RULES, now: NOW } as const;

/** Opened to its end. */
async function whole(body: any, keys: SovguardKeys) {
  const a = await openAsk(body, keys);
  assert.equal(a.take(body).last, true);
  return a;
}

test('the answer: signed, sealed, about this question, and always of one size', async () => {
  const { keys, q, body } = await asked();
  const wire = (await whole(body, keys)).answer(verdict);
  const { kept } = await guard();
  assert.deepEqual(openAnswer(wire, q.keys, kept.signing[0].key), { result: 'passed', code: 'checked', rules: RULES, ts: NOW });
  const other = (await whole(body, keys)).answer({ ...verdict, result: 'not_checked', code: 'model_failed' });
  assert.equal(JSON.stringify(other).length, JSON.stringify(wire).length);
  assert.ok(!JSON.stringify(wire).includes('passed'));
});

const why = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e: any) {
    assert.equal(e.name, 'NotChecked', String(e.stack));
    return e.code;
  }
  return 'taken';
};

test('an answer to another question, or signed by somebody else, doesn\'t count', async () => {
  const { keys, q, body } = await asked();
  const { kept } = await guard();
  const signer = kept.signing[0].key;
  const wire = (await whole(body, keys)).answer(verdict);
  assert.equal(why(() => openAnswer(wire, q.keys, signer)), 'taken');
  // The same words were passed before: that answer sent again.
  const again = await asked();
  assert.equal(why(() => openAnswer(wire, again.q.keys, signer)), 'answer_form');
  assert.equal(why(() => openAnswer(wire, q.keys, STRANGER_KEY)), 'answer_signature');
  for (const bad of [null, {}, 'x', { ...wire, v: 2 }, { ...wire, more: 1 }, { ...wire, c: changed(wire.c, 9) }, { ...wire, n: changed(wire.n, 9) }, { v: 1, n: wire.n, c: 'x' }]) assert.equal(why(() => openAnswer(bad, q.keys, signer)), 'answer_form');
});
const STRANGER_KEY = signingKey('stranger', NOW).key;

test('what is signed is held against what was asked, field by field, even when it is sealed under the right key', async () => {
  const { q } = await asked();
  const { sealAnswer, answerText } = await import('../../src/sealed-hire/sovguard/answer');
  const { secret, key } = signingKey('sig', NOW - DAY);
  const good = { question: q.keys.hash, result: 'passed', code: 'checked', rules: RULES, ts: NOW } as const;
  const put = (text: string) => why(() => openAnswer(sealAnswer(text, secret, q.keys), q.keys, key));
  const text = answerText(good);
  assert.equal(text, `J41-SG-ANSWER|v:1|Question:${q.keys.hash}|Result:passed|Code:checked|Rules:${RULES}|Ts:${NOW}`);
  assert.equal(put(text), 'taken');
  assert.equal(put(answerText({ ...good, question: h64('0') })), 'answer_other');
  for (const bad of [`${text}|x`, `${text}\n`, text.replace('v:1', 'v:2'), text.replace('passed', 'safe'), text.replace('Code:checked', 'Code:patterns_only'), text.replace('Code:checked', 'Code:'), text.replace(RULES, 'x'), text.replace(`Ts:${NOW}`, 'Ts:soon')]) assert.equal(put(bad), 'answer_form', bad);
});

test('SovGuard\'s half signs "flagged" only for what it opened whole, and only with the one code for it', async () => {
  const { keys, body, q } = await asked();
  const { kept } = await guard();
  const b = await openAsk(body, keys);
  const doubt = { ...verdict, result: 'flagged', code: 'suspicious' } as const;
  assert.throws(() => b.answer(doubt), refused('HIRE_VALUE', 'result'), 'nothing was opened yet');
  b.take(body);
  for (const bad of [{ code: 'checked' }, { code: 'attack' }, { result: 'stopped' }, { result: 'passed' }, { result: 'not_checked' }]) assert.throws(() => b.answer({ ...doubt, ...bad } as any), refused('HIRE_VALUE', 'answer'), JSON.stringify(bad));
  assert.deepEqual(openAnswer(b.answer(doubt), q.keys, kept.signing[0].key), { result: 'flagged', code: 'suspicious', rules: RULES, ts: NOW });
});

test('SovGuard\'s half signs "passed" only for what it opened whole, and only with the one code for it', async () => {
  const { keys, body, q } = await asked();
  const { kept } = await guard();
  const b = await openAsk(body, keys);
  assert.throws(() => b.answer(verdict), refused('HIRE_VALUE', 'result'), 'nothing was opened yet');
  b.take(body);
  for (const bad of [{ code: 'patterns_only' }, { result: 'safe' }, { result: 'stopped', code: 'checked' }, { result: 'not_checked', code: 'checked' }, { result: 'stopped', code: 'with blank' }, { result: 'stopped', code: '' }, { rules: 'x' }, { now: 1.5 }]) {
    assert.throws(() => b.answer({ ...verdict, ...bad } as any), refused('HIRE_VALUE'), JSON.stringify(bad));
  }
  assert.equal(openAnswer(b.answer({ ...verdict, result: 'stopped', code: 'something_new' }), q.keys, kept.signing[0].key).code, 'something_new');
  // Once answered, it is forgotten.
  assert.throws(() => b.answer(verdict), refused('HIRE_VALUE', 'result'));
  assert.equal(b.words, null);
});

test('SovGuard starts only with keys that fit together and that the identity signed', async () => {
  const { kept } = await guard();
  const [signing] = kept.signing;
  const [sealing] = kept.sealing;
  const load = (over: any, o: any = owner, now = NOW) => loadSovguardKeys({ ...kept, ...over }, o, now);
  const { keys } = await guard();
  assert.deepEqual(keys.list, { v: 1, signing: [{ key: signing.key, binding: signing.binding, sig: signing.sig }], sealing: [{ key: sealing.key, binding: sealing.binding, sig: sealing.sig }] });
  assert.ok(!JSON.stringify(keys).includes(Buffer.from(signing.secret).toString('hex').slice(0, 16)));
  const no = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: any) => { assert.equal(e.name, 'NotChecked', String(e.stack)); assert.equal(e.code, code); return true; });
  await no(load({ signing: [] }), 'keys_form');
  await no(load({ sealing: [] }), 'keys_form');
  await no(load({}, { ...owner, primaryAddresses: [STRANGER.address] }), 'keys_signature');
  await no(load({}, owner, NOW + 100 * DAY), 'keys_over');
  await no(load({}, owner, NOW + 8 * DAY), 'keys_over');
  await no(load({ signing: [{ ...signing, secret: new Uint8Array(32) }] }), 'keys_signature');
  await no(load({ sealing: [{ ...sealing, secret: new Uint8Array(32) }] }), 'keys_signature');
  // A key that is over is neither served nor kept; the next signing key can lie there before its time.
  const more = await load({ signing: [signingKey('over', NOW - 91 * DAY), signing, signingKey('next', NOW + 30 * DAY)], sealing: [await sealingKey('last week', signing, NOW - DAY + 1), sealing] });
  assert.deepEqual([more.list.signing.length, more.list.sealing.length], [2, 2]);
});

test('a file in pieces: each bound to the question and its number, one answer at the end', async () => {
  const content = Buffer.alloc(2_500_000, 'one line of a long file\n');
  const { keys, q, cut, body } = await askedFile(content);
  assert.equal(cut.length, 3);
  assert.ok(JSON.stringify(body(0)).length + QUESTION_MAX - q.question.length <= SOVGUARD_BODY_MAX);
  const a = await openAsk(body(0), keys);
  assert.deepEqual([a.what, a.file, a.words], ['file', { name: 'notes.txt', type: 'text/plain', size: content.length }, null]);
  const got: Uint8Array[] = [];
  for (let n = 0; n < 3; n++) {
    assert.throws(() => a.answer(verdict), refused('HIRE_VALUE', 'result'));
    const t = a.take(body(n));
    assert.equal(t.last, n === 2);
    got.push(t.content);
  }
  assert.ok(Buffer.concat(got).equals(content));
  assert.equal(a.words, null);
  const { kept } = await guard();
  assert.equal(openAnswer(a.answer(verdict), q.keys, kept.signing[0].key).result, 'passed');
  const empty = await askedFile(Buffer.alloc(0));
  const e = await openAsk(empty.body(0), keys);
  assert.deepEqual([e.take(empty.body(0)).content.length, e.answer(verdict).v], [0, 1]);
});

test('a piece that is swapped, repeated, left out, or from another question isn\'t taken', async () => {
  const content = Buffer.alloc(2_500_000, 'x');
  const { keys, cut, body } = await askedFile(content);
  const other = await askedFile(content);
  await assert.rejects(openAsk(body(1), keys), gone('gone'), 'the first one is missing');
  const a = await openAsk(body(0), keys);
  a.take(body(0));
  const no = (b: any) => assert.throws(() => a.take(b), gone('form'));
  no(body(0));
  no(body(2));
  no({ ...body(1), piece: 2 });
  no({ ...body(0), piece: 1 });
  no(body(1, cut[1].subarray(0, 1000)));
  no(other.body(1));
  assert.equal(a.take(body(1)).last, false);
  // Behind the end of the file there is nothing but zeros.
  const more = Buffer.from(cut[2]);
  more[more.length - 1] = 1;
  no(body(2, more));
  assert.equal(a.take(body(2)).last, true);
  no(body(2));
  no({ ...body(2), piece: 3 });
  no(body(3, Buffer.alloc(0)));
});

test('a file that isn\'t the one that the question names is never passed', async () => {
  const { keys, cut, body } = await askedFile(Buffer.alloc(1_200_000, 'x'));
  const bent = Buffer.from(cut[1]);
  bent[0] ^= 1;
  const a = await openAsk(body(0), keys);
  a.take(body(0));
  assert.throws(() => a.take(body(1, bent)), gone('form'));
  assert.throws(() => a.answer(verdict), refused('HIRE_VALUE', 'result'));
});

test('after the first piece SovGuard can say at once that it doesn\'t look into this kind', async () => {
  const { keys, q, body } = await askedFile(Buffer.alloc(1_200_000, 'x'));
  const { kept } = await guard();
  const a = await openAsk(body(0), keys);
  a.take(body(0));
  assert.deepEqual(openAnswer(a.answer({ ...verdict, result: 'not_checked', code: 'kind_not_supported' }), q.keys, kept.signing[0].key), { result: 'not_checked', code: 'kind_not_supported', rules: RULES, ts: NOW });
  a.forget();
  assert.throws(() => a.take(body(1)), gone('form'));
});
