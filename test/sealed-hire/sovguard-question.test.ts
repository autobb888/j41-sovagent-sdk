/** The question and the answer: one sealed whole each, and what SovGuard's half does with them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sealedFileSize, sealFile } from '../../src/sealed-hire/index';
import { openAnswer } from '../../src/sealed-hire/sovguard/answer';
import { QUESTION_MAX, SOVGUARD_BODY_MAX, SOVGUARD_PIECE, pieceTag, sealQuestion, type SovguardQuestion } from '../../src/sealed-hire/sovguard/question';
import { askHash, loadSovguardKeys, openAsk, type SovguardKeys } from '../../src/sealed-hire/sovguard/server';
import { changed, fixedRandom, h64, refused } from './helper';
import { DAY, GUARD_ID, NOW, OWNER, sealingKey, signingKey, STRANGER } from './sovguard-helper';

const V = JSON.parse(readFileSync(join(__dirname, 'vectors.json'), 'utf8'));
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const RULES = h64('ab');
const chat = V.messages.list[0];
const PASS = 'pass-that-nobody-looks-into';

const owner = { identity: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1, network: 'verustest' as const };
let made: Promise<{ keys: SovguardKeys; kept: any }> | null = null;
const guard = () => (made ??= (async () => {
  const signing = signingKey('sig', NOW - DAY);
  const kept = { signing: [signing], sealing: [await sealingKey('kem', signing, NOW - DAY)] };
  return { keys: await loadSovguardKeys(kept, owner, NOW), kept };
})());

const question = (over: Partial<SovguardQuestion> = {}): SovguardQuestion => ({
  what: 'message', sealed: sha(chat.frame), key: h(chat.key), file: null, mode: 'user_chat', canaries: ['blue heron'], exceptions: ['https://example.com/logo.png'], pass: PASS, ...over,
});
async function asked(over: Partial<SovguardQuestion> = {}, sealed: string = chat.frame) {
  const { keys } = await guard();
  const q = await sealQuestion(question(over), keys.newest);
  return { q, keys, body: { question: q.question, sealed } };
}
const gone = (code: string) => (e: any) => {
  assert.equal(e?.name, 'SovguardRefusal', String(e?.stack ?? e));
  assert.deepEqual([e.code, e.body], [code, { error: code }]);
  assert.ok(e.status >= 400 && e.status < 500);
  return true;
};

test('a message, as SovGuard sees it: the words, the rules and the pass, and nothing about who asks', async () => {
  const { keys, body } = await asked();
  const a = await openAsk(body, keys);
  assert.deepEqual([a.what, a.kind, a.words, a.mode, a.canaries, a.exceptions, a.pass, a.file], ['message', 'chat', ['Bitte bis morgen.'], 'user_chat', ['blue heron'], ['https://example.com/logo.png'], PASS, null]);
  assert.equal(a.hash, sha(body.question));
  assert.equal(askHash(body), a.hash);
});

test('an order', async () => {
  const { keys, body } = await asked({ what: 'order', sealed: sha(V.order.send.packet), key: h(V.order.packetKey) }, V.order.send.packet);
  const a = await openAsk(body, keys);
  assert.deepEqual([a.what, a.kind, a.words], ['order', null, [V.order.text]]);
});

test('the words of a budget are all words, not only the text', async () => {
  const m = V.messages.list.find((x: any) => x.kind === 'budget_reason');
  const { keys, body } = await asked({ sealed: sha(m.frame), key: h(m.key) }, m.frame);
  assert.deepEqual((await openAsk(body, keys)).words, ['Und Bilder.', '4 × 0.5']);
});

test('from outside: which key it is for, and its size step; no text, no key, no pass', async () => {
  const { keys, q } = await asked();
  const o = JSON.parse(q.question);
  assert.deepEqual(Object.keys(o), ['h', 'w', 'n', 'c']);
  assert.deepEqual(o.h, { v: 1, suite: 'j41-seal-v2', key: Buffer.from(keys.newest.keyId).toString('hex') });
  assert.equal(Buffer.from(o.c, 'base64url').length, 1024 + 16);
  const flat = [q.question, Buffer.from(o.c, 'base64url').toString('latin1'), Buffer.from(o.w, 'base64url').toString('latin1')].join('\n');
  for (const s of [PASS, 'heron', 'example.com', 'user_chat', chat.key, Buffer.from(chat.key, 'hex').toString('base64url'), sha(chat.frame)]) assert.ok(!flat.includes(s), s);
  // Another question of the same kind has the same size, however long its words are.
  const { q: longer } = await asked({ canaries: ['a'.repeat(100)], pass: 'b'.repeat(200) });
  assert.equal(longer.question.length, q.question.length);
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
  // The sealed message beside it is another one.
  await assert.rejects(openAsk({ ...body, sealed: V.messages.list[1].frame }, keys), gone('form'));
});

test('an unknown field, version, kind or mode is refused, and so is what is too large', async () => {
  const { keys, body } = await asked();
  const o = JSON.parse(body.question);
  for (const bad of [
    null, [], 'x', {}, { question: body.question }, { ...body, more: 1 }, { ...body, sealed: 5 }, { ...body, question: null }, { ...body, question: `${body.question} ` }, { ...body, question: JSON.stringify({ ...o, x: 1 }) },
    { ...body, question: 'x'.repeat(QUESTION_MAX + 1) }, { ...body, sealed: 'x'.repeat(32769) }, { ...body, piece: 0, tag: 'x' }, { ...body, piece: 0 },
  ]) await assert.rejects(openAsk(bad, keys), gone('form'), JSON.stringify(bad)?.slice(0, 60));
  assert.ok(body.question.length <= QUESTION_MAX);
  // Refused before anything of it is hashed or read.
  for (const long of [{ ...body, question: 'x'.repeat(QUESTION_MAX + 1) }, { ...body, sealed: 'x'.repeat(SOVGUARD_BODY_MAX) }]) assert.throws(() => askHash(long), gone('form'));

  // The asking side makes none of these, so they are sealed here past its checks.
  const { sealContent } = await import('../../src/sealed-hire/sovguard/question');
  const good = { v: 1, what: 'message', sealed: sha(chat.frame), key: Buffer.from(chat.key, 'hex').toString('base64url'), file: null, mode: 'user_chat', canaries: [], exceptions: [], pass: null, nonce: h64('cd') };
  const put = async (x: any) => ({ question: (await sealContent(typeof x === 'string' ? x : JSON.stringify(x), keys.newest)).question, sealed: chat.frame });
  await openAsk(await put(good), keys);
  const { pass, ...without } = good;
  for (const bad of [
    'no json', { ...good, who: 'i7x' }, without, { ...good, v: 2 }, { ...good, what: 'contract' }, { ...good, mode: 'anything' }, { ...good, canaries: 'x' }, { ...good, canaries: [''] }, { ...good, canaries: Array(21).fill('x') },
    { ...good, canaries: ['x'.repeat(201)] }, { ...good, exceptions: Array(51).fill('x') }, { ...good, exceptions: ['x'.repeat(501)] }, { ...good, exceptions: [5] }, { ...good, pass: '' }, { ...good, pass: 'x'.repeat(2049) }, { ...good, nonce: 'x' },
    { ...good, key: 'x' }, { ...good, sealed: h64('0') }, { ...good, file: { size: 1, name: 'a', type: 'b' } }, `${JSON.stringify(good)} `,
  ]) await assert.rejects(openAsk(await put(bad), keys), gone('form'), JSON.stringify(bad).slice(-60));
});

test('the asking side refuses the same values before it seals', async () => {
  const { keys } = await guard();
  for (const bad of [{ what: 'contract' }, { mode: 'x' }, { mode: undefined }, { canaries: [''] }, { exceptions: ['x'.repeat(501)] }, { pass: '' }, { pass: 5 }, { sealed: 'x' }, { key: new Uint8Array(31) }, { file: { size: 1, name: 'a', type: 'b' } }, { what: 'file' }, { more: 1 }]) {
    await assert.rejects(sealQuestion(question(bad as any), keys.newest), refused('HIRE_VALUE', undefined, [PASS]), JSON.stringify(bad));
  }
  // All limits at once don't fit into one sealed text.
  await assert.rejects(sealQuestion(question({ exceptions: Array(50).fill('x'.repeat(500)) }), keys.newest), refused('HIRE_VALUE', 'exceptions'));
});

test('a list of files is never handed in: it holds the keys of all files', async () => {
  const m = V.messages.list.find((x: any) => x.kind === 'file');
  const { keys, body } = await asked({ sealed: sha(m.frame) }, m.frame);
  await assert.rejects(openAsk(body, keys), gone('form'));
});

const verdict = { result: 'passed', code: 'checked', rules: RULES, now: NOW } as const;

test('the answer: signed, sealed, about this question and this message, and always of one size', async () => {
  const { keys, q, body } = await asked();
  const wire = (await openAsk(body, keys)).answer(verdict);
  const { kept } = await guard();
  assert.deepEqual(openAnswer(wire, q.keys, sha(chat.frame), kept.signing[0].key), { result: 'passed', code: 'checked', rules: RULES, ts: NOW });
  const other = (await openAsk(body, keys)).answer({ ...verdict, result: 'not_checked', code: 'model_failed' });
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

test('an answer to another question, to another message, or signed by somebody else doesn\'t count', async () => {
  const { keys, q, body } = await asked();
  const { kept } = await guard();
  const signer = kept.signing[0].key;
  const wire = (await openAsk(body, keys)).answer(verdict);
  assert.equal(why(() => openAnswer(wire, q.keys, sha(chat.frame), signer)), 'taken');
  // The same message was passed before: that answer sent again.
  const again = await asked();
  assert.equal(why(() => openAnswer(wire, again.q.keys, sha(chat.frame), signer)), 'answer_form');
  assert.equal(why(() => openAnswer(wire, q.keys, h64('0'), signer)), 'answer_other');
  assert.equal(why(() => openAnswer(wire, q.keys, sha(chat.frame), STRANGER_KEY)), 'answer_signature');
  for (const bad of [null, {}, 'x', { ...wire, v: 2 }, { ...wire, more: 1 }, { ...wire, c: changed(wire.c, 9) }, { ...wire, n: changed(wire.n, 9) }, { v: 1, n: wire.n, c: 'x' }]) assert.equal(why(() => openAnswer(bad, q.keys, sha(chat.frame), signer)), 'answer_form');
});
const STRANGER_KEY = signingKey('stranger', NOW).key;

test('what is signed is held against what was asked, field by field, even when it is sealed under the right key', async () => {
  const { q } = await asked();
  const { sealAnswer, answerText } = await import('../../src/sealed-hire/sovguard/answer');
  const { secret, key } = signingKey('sig', NOW - DAY);
  const good = { question: q.keys.hash, sealed: sha(chat.frame), result: 'passed', code: 'checked', rules: RULES, ts: NOW } as const;
  const put = (text: string) => why(() => openAnswer(sealAnswer(text, secret, q.keys), q.keys, sha(chat.frame), key));
  const text = answerText(good);
  assert.equal(text, `J41-SG-ANSWER|v:1|Question:${q.keys.hash}|Sealed:${sha(chat.frame)}|Result:passed|Code:checked|Rules:${RULES}|Ts:${NOW}`);
  assert.equal(put(text), 'taken');
  assert.equal(put(answerText({ ...good, question: h64('0') })), 'answer_other');
  assert.equal(put(answerText({ ...good, sealed: h64('0') })), 'answer_other');
  for (const bad of [`${text}|x`, `${text}\n`, text.replace('v:1', 'v:2'), text.replace('passed', 'safe'), text.replace('Code:checked', 'Code:patterns_only'), text.replace('Code:checked', 'Code:'), text.replace(RULES, 'x'), text.replace(`Ts:${NOW}`, 'Ts:soon')]) assert.equal(put(bad), 'answer_form', bad);
});

test('SovGuard\'s half signs "passed" only for what it opened whole, and only with the one code for it', async () => {
  const { keys, body, q } = await asked();
  const wrong = await asked({ key: new Uint8Array(32) });
  const a = await openAsk(wrong.body, wrong.keys);
  assert.equal(a.words, null);
  assert.throws(() => a.answer(verdict), refused('HIRE_VALUE', 'result'));
  const { kept } = await guard();
  assert.equal(openAnswer(a.answer({ ...verdict, result: 'not_checked', code: 'not_opened' }), wrong.q.keys, sha(chat.frame), kept.signing[0].key).code, 'not_opened');
  const b = await openAsk(body, keys);
  for (const bad of [{ code: 'patterns_only' }, { result: 'safe' }, { result: 'stopped', code: 'checked' }, { result: 'not_checked', code: 'checked' }, { result: 'stopped', code: 'with blank' }, { result: 'stopped', code: '' }, { rules: 'x' }, { now: 1.5 }]) {
    assert.throws(() => b.answer({ ...verdict, ...bad } as any), refused('HIRE_VALUE'), JSON.stringify(bad));
  }
  assert.equal(openAnswer(b.answer({ ...verdict, result: 'stopped', code: 'something_new' }), q.keys, sha(chat.frame), kept.signing[0].key).code, 'something_new');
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

/** A file, sealed, and cut as it is handed in. */
async function sealedFile(content: Uint8Array, name = 'notes.txt') {
  const f = sealFile([content], { name, type: 'text/plain' }, { random: fixedRandom(name) });
  const parts: Uint8Array[] = [];
  for await (const p of f.sealed) parts.push(p);
  const all = Buffer.concat(parts);
  const cut: Buffer[] = [];
  for (let at = 0; at < all.length; at += SOVGUARD_PIECE) cut.push(all.subarray(at, at + SOVGUARD_PIECE));
  const { key, hash, size, type } = f.file();
  return { cut, sealed: hash, key: Uint8Array.from(Buffer.from(key, 'base64url')), file: { size, name, type } };
}
async function askedFile(content: Uint8Array) {
  const { keys } = await guard();
  const f = await sealedFile(content);
  const q = await sealQuestion(question({ what: 'file', sealed: f.sealed, key: f.key, file: f.file }), keys.newest);
  const body = (n: number, bytes: Uint8Array = f.cut[n], tag = pieceTag(q.keys, n, bytes)) => ({ question: q.question, sealed: Buffer.from(bytes).toString('base64url'), piece: n, tag });
  return { keys, f, q, body };
}

test('a file in pieces: each bound to the file and its number, one answer at the end over the hash of the whole', async () => {
  const content = Buffer.alloc(2_500_000, 'one line of a long file\n');
  const { keys, f, q, body } = await askedFile(content);
  assert.equal(f.cut.length, 3);
  assert.equal(f.cut.reduce((n, c) => n + c.length, 0), sealedFileSize(content.length));
  assert.ok(JSON.stringify(body(0)).length <= SOVGUARD_BODY_MAX);
  const a = await openAsk(body(0), keys);
  assert.deepEqual([a.what, a.file, a.words], ['file', { size: content.length, name: 'notes.txt', type: 'text/plain' }, null]);
  const got: Uint8Array[] = [];
  for (let n = 0; n < 3; n++) {
    assert.throws(() => a.answer(verdict), refused('HIRE_VALUE', 'result'));
    const t = a.take(body(n));
    assert.deepEqual([t.opened, t.last], [true, n === 2]);
    got.push(...t.content);
  }
  assert.ok(Buffer.concat(got).equals(content));
  const { kept } = await guard();
  assert.equal(openAnswer(a.answer(verdict), q.keys, f.sealed, kept.signing[0].key).result, 'passed');
});

test('a piece that is swapped, repeated, left out, or from another question isn\'t taken', async () => {
  const content = Buffer.alloc(2_500_000, 'x');
  const { keys, f, body } = await askedFile(content);
  const other = await askedFile(content);
  await assert.rejects(openAsk(body(1), keys), gone('gone'), 'the first one is missing');
  await assert.rejects(openAsk(body(0, f.cut[0], pieceTag(other.q.keys, 0, f.cut[0])), keys), gone('form'));
  const a = await openAsk(body(0), keys);
  a.take(body(0));
  const no = (b: any) => assert.throws(() => a.take(b), gone('form'));
  no(body(0));
  no(body(2));
  no({ ...body(1), piece: 2 });
  no({ ...body(0), piece: 1 });
  no(body(1, f.cut[0], body(1).tag));
  no(body(1, f.cut[1].subarray(0, 1000)));
  no({ ...body(1), question: other.q.question });
  no(other.body(1));
  no({ ...body(1), sealed: chat.frame });
  no({ ...body(1), piece: 1.5 });
  assert.equal(a.take(body(1)).last, false);
  assert.equal(a.take(body(2)).last, true);
});

test('a file that isn\'t the one of the question is never passed', async () => {
  const { keys, f, q, body } = await askedFile(Buffer.alloc(1_200_000, 'x'));
  const bent = Buffer.from(f.cut[1]);
  bent[bent.length - 1] ^= 1;
  const a = await openAsk(body(0), keys);
  a.take(body(0));
  const t = a.take(body(1, bent));
  assert.deepEqual([t.opened, t.last], [false, true]);
  assert.throws(() => a.answer(verdict), refused('HIRE_VALUE', 'result'));
  const { kept } = await guard();
  assert.equal(openAnswer(a.answer({ ...verdict, result: 'not_checked', code: 'not_opened' }), q.keys, f.sealed, kept.signing[0].key).code, 'not_opened');
});

test('after the first piece SovGuard can say at once that it doesn\'t look into this kind', async () => {
  const { keys, f, q, body } = await askedFile(Buffer.alloc(1_200_000, 'x'));
  const { kept } = await guard();
  const a = await openAsk(body(0), keys);
  assert.deepEqual(openAnswer(a.answer({ ...verdict, result: 'not_checked', code: 'kind_not_supported' }), q.keys, f.sealed, kept.signing[0].key), { result: 'not_checked', code: 'kind_not_supported', rules: RULES, ts: NOW });
});
