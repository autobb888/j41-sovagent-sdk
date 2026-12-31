/** The sealed question for the price of some rows, and the seller's sealed answer, from both ends. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import {
  checkQuestionParts, openHirePacket, openPriceAnswer, openPriceQuestion, parsePriceAnswer, PRICE_ANSWERS, sealHirePacket, sealPriceAnswer, sealPriceQuestion, type PriceAnswer, type PriceQuestion,
} from '../../src/sealed-hire/index';
import { generateSealKeys, unwrapSecret, wrapSecret, type SealKeyPair } from '../../src/crypto/seal-v2/index';
import { decodeWrap, encodeWrap } from '../../src/contracts/wire';
import { checkQuestion, type Question } from '../../src/sovdata/index';
import { BUYER, changed, fixedRandom, h64, hex, refused, SELLER } from './helper';

const FIELDS = [{ name: 'city', type: 'string' as const }, { name: 'price', type: 'number' as const }];
const ROWS: Question = { buy: 'rows', where: [{ field: 'city', op: 'eq', value: 'Köln' }], sort: { field: 'price', dir: 'desc' }, limit: 100 };
const ASK: PriceQuestion = { dataset: 'city-prices', edition: 4, question: ROWS };
const RECORD = { rows: 5000, bytes: 700000, edition: { number: 4, sha256: h64('ab') } };
const COUNT = { rows: 80, bytes: 9000, editionSha256: h64('ab') };

let intake: SealKeyPair;
let other: SealKeyPair;
before(async () => {
  [intake, other] = await Promise.all(['intake', 'other intake'].map((name) => generateSealKeys(fixedRandom(name)(32), { fromIAddr: SELLER, toIAddr: SELLER, index: 1 })));
});
const ask = (over: object = {}) => sealPriceQuestion({ ...ASK, to: SELLER, intakeKey: intake.pub, random: fixedRandom('a question'), ...over });
const unB64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const lp = (...parts: string[]) => Buffer.concat(parts.flatMap((s) => [u32(Buffer.byteLength(s)), Buffer.from(s)]));
const keyByHand = (kHire: Uint8Array, salt: string, of: string) => new Uint8Array(hkdfSync('sha256', kHire, Buffer.from(salt), lp(of), 32));
/** The content of a filled-up text: its length in two bytes, itself, and zeros. */
const filledWith = (b: Uint8Array) => Buffer.from(b.subarray(2, 2 + ((b[0] << 8) | b[1]))).toString();

test('a question goes to the seller and the answer comes back', async () => {
  const { send, keep } = await ask();
  assert.deepEqual(Object.keys(send), ['packet', 'wrap']);
  const got = await openPriceQuestion(send, SELLER, [other, intake]);
  assert.deepEqual(got.asked, ASK);
  assert.equal(got.hash, keep.hash);
  assert.deepEqual(got.kHire, keep.kHire);
  // The seller's program holds it to its own columns.
  assert.deepEqual(checkQuestion(got.asked.question, FIELDS), { ok: true, question: ROWS });

  const wire = sealPriceAnswer(COUNT, got);
  assert.deepEqual(openPriceAnswer(wire, keep, { question: ROWS, record: RECORD }), COUNT);
  for (const code of Object.keys(PRICE_ANSWERS) as (keyof typeof PRICE_ANSWERS)[]) {
    assert.deepEqual(openPriceAnswer(sealPriceAnswer({ code }, got), keep, { question: ROWS, record: RECORD }), { code });
  }
});

test('the bytes of a question, taken apart by hand', async () => {
  const { send, keep } = await ask();
  const { h, n, c, ...more } = JSON.parse(send.packet);
  assert.deepEqual(more, {});
  assert.deepEqual(h, { v: 2, suite: 'j41-seal-v2', hireNonce: h.hireNonce, intakeKey: hex(intake.pub.keyId) });
  const key = keyByHand(keep.kHire, 'j41/v2/question', h.hireNonce);
  const plain = xchacha20poly1305(key, unB64(n), Buffer.from(JSON.stringify(h))).decrypt(unB64(c));
  assert.equal(plain.length, 256);
  assert.equal(filledWith(plain), '{"dataset":"city-prices","edition":4,"question":{"buy":"rows","limit":100,"sort":{"dir":"desc","field":"price"},"where":[{"field":"city","op":"eq","value":"Köln"}]},"v":1}');
  // The key is sealed for the seller, under a purpose of its own, and nobody is named as the one who asks.
  const context = { jobRef: h.hireNonce, senderIAddr: '-', recipientIAddr: SELLER, recipientKeyId: intake.pub.keyId, purpose: 'hire-question' };
  assert.deepEqual(await unwrapSecret(decodeWrap(send.wrap), intake, context), keep.kHire);
});

test('the bytes of an answer, taken apart by hand: always the same length, and new random numbers each time', async () => {
  const { send, keep } = await ask();
  const got = await openPriceQuestion(send, SELLER, [intake]);
  const wires = [sealPriceAnswer(COUNT, got), sealPriceAnswer(COUNT, got), sealPriceAnswer({ code: 'DATASET_NO_ROWS' }, got), sealPriceAnswer({ rows: 20000, bytes: 104857600, editionSha256: h64('ab') }, got)];
  assert.equal(new Set(wires.map((w) => w.length)).size, 1);
  assert.equal(new Set(wires.map((w) => JSON.parse(w).n)).size, 4);
  const said = wires.map((wire) => {
    const { n, c, ...more } = JSON.parse(wire);
    assert.deepEqual(more, {});
    const plain = xchacha20poly1305(keyByHand(keep.kHire, 'j41/v2/answer', keep.hash), unB64(n), lp('j41/v2/answer', keep.hash)).decrypt(unB64(c));
    assert.equal(plain.length, 256);
    return filledWith(plain);
  });
  assert.deepEqual(said.slice(1, 3), [`{"bytes":9000,"editionSha256":"${h64('ab')}","rows":80}`, '{"code":"DATASET_NO_ROWS"}']);
});

test('each question has a key of its own, also the same question twice', async () => {
  const [a, b] = [await ask({ random: undefined }), await ask({ random: undefined })];
  assert.notDeepEqual(a.keep.kHire, b.keep.kHire);
  assert.notEqual(a.keep.hash, b.keep.hash);
  const answer = sealPriceAnswer(COUNT, await openPriceQuestion(a.send, SELLER, [intake]));
  assert.throws(() => openPriceAnswer(answer, b.keep, { question: ROWS, record: RECORD }), refused('HIRE_ANSWER_NOT_OPENED'));
  // The answer to another packet, with the same key.
  assert.throws(() => openPriceAnswer(answer, { ...a.keep, hash: b.keep.hash }, { question: ROWS, record: RECORD }), refused('HIRE_ANSWER_NOT_OPENED'));
});

test('a question can\'t be taken for an order, nor an order for a question', async () => {
  const { send } = await ask();
  const { hireNonce } = JSON.parse(send.packet).h;
  for (const context of [
    { jobRef: hireNonce, senderIAddr: '-', recipientIAddr: SELLER, recipientKeyId: intake.pub.keyId, purpose: 'hire-intake' },
    { jobRef: hireNonce, senderIAddr: BUYER, recipientIAddr: SELLER, recipientKeyId: intake.pub.keyId, purpose: 'hire-question' },
  ]) await assert.rejects(unwrapSecret(decodeWrap(send.wrap), intake, context));
  const order = await sealHirePacket({ text: 'Words', from: BUYER, to: SELLER, intakeKey: intake.pub });
  await assert.rejects(openPriceQuestion({ packet: order.send.packet, wrap: order.send.wrap }, SELLER, [intake]), refused('HIRE_QUESTION_NOT_OPENED'));
  // Also with the wrap of a question: the salt of the key is another one.
  const { hireNonce: nonce } = order.facts;
  const wrap = encodeWrap(await wrapSecret(order.keep.kHire, intake.pub, { jobRef: nonce, senderIAddr: '-', recipientIAddr: SELLER, recipientKeyId: intake.pub.keyId, purpose: 'hire-question' }));
  await assert.rejects(openPriceQuestion({ packet: order.send.packet, wrap }, SELLER, [intake]), refused('HIRE_QUESTION_FORM'));
});

test('a question for another key, another seller, or with a changed wrap isn\'t opened', async () => {
  const { send } = await ask();
  await assert.rejects(openPriceQuestion(send, SELLER, [other]), refused('HIRE_QUESTION_NOT_OPENED'));
  await assert.rejects(openPriceQuestion(send, SELLER, []), refused('HIRE_QUESTION_NOT_OPENED'));
  await assert.rejects(openPriceQuestion(send, BUYER, [intake]), refused('HIRE_QUESTION_NOT_OPENED'));
  await assert.rejects(openPriceQuestion({ ...send, wrap: changed(send.wrap) }, SELLER, [intake]), refused('HIRE_QUESTION_NOT_OPENED'));
  const { c } = JSON.parse(send.packet);
  await assert.rejects(openPriceQuestion({ ...send, packet: send.packet.replace(c, changed(c)) }, SELLER, [intake]), refused('HIRE_QUESTION_FORM'));
});

test('what Junction41 can check of a question without a key: its form, for which key it is, and the hash that it counts by', async () => {
  const { send, keep } = await ask();
  assert.deepEqual(checkQuestionParts(send), { hash: keep.hash, intakeKey: hex(intake.pub.keyId) });
  const { packet, wrap } = send;
  for (const wrong of [
    undefined, null, {}, 'x', { packet }, { wrap }, { packet, wrap: wrap.slice(0, -4) }, { packet, wrap: `${wrap}AAAA` }, { packet, wrap: wrap.replace(/^./, '=') }, { packet: ` ${packet}`, wrap }, { packet: '', wrap }, { packet: 5, wrap },
    { packet: packet.replace('"v":2', '"v":3'), wrap }, { packet: packet.replace(/"c":"..../, '"c":"'), wrap }, { packet: packet.replace('}', ',"from":"me"}'), wrap }, { packet, wrap, from: BUYER },
  ]) {
    assert.throws(() => checkQuestionParts(wrong as any), refused('HIRE_QUESTION_FORM'), JSON.stringify(wrong)?.slice(0, 60));
    await assert.rejects(openPriceQuestion(wrong as any, SELLER, [intake]), refused('HIRE_QUESTION_FORM'));
  }
});

test('only a question about rows is sealed, and only for a seller\'s key that works', async () => {
  for (const [wrong, field] of [
    [{ question: { buy: 'whole' } }, 'question'], [{ question: undefined }, 'question'], [{ question: { ...ROWS, q: undefined, where: 'x'.repeat(9000) } }, 'question'], [{ question: { buy: 'rows', where: [NaN] } }, 'question'],
    [{ dataset: '' }, 'dataset'], [{ dataset: 5 }, 'dataset'], [{ edition: 0 }, 'edition'], [{ edition: 1.5 }, 'edition'], [{ edition: '4' }, 'edition'], [{ to: 'shop@' }, 'To'],
    [{ intakeKey: undefined }, 'intakeKey'], [{ intakeKey: { ...intake.pub, verusAddress: new Uint8Array(43) } }, 'intakeKey'],
  ] as const) await assert.rejects(ask(wrong), refused('HIRE_VALUE', field, ['Köln']), JSON.stringify(wrong).slice(0, 60));
});

/** A question with this text in it, sealed by somebody who doesn't use this code. */
async function askWith(text: string) {
  const { send, keep } = await ask();
  const { h, n } = JSON.parse(send.packet);
  const size = [256, 1024, 4096, 16384].find((s) => Buffer.byteLength(text) + 2 <= s)!;
  const plain = Buffer.alloc(size);
  plain.writeUInt16BE(Buffer.byteLength(text));
  plain.write(text, 2);
  const c = Buffer.from(xchacha20poly1305(keyByHand(keep.kHire, 'j41/v2/question', h.hireNonce), unB64(n), Buffer.from(JSON.stringify(h))).encrypt(plain)).toString('base64url');
  return { packet: `{"h":${JSON.stringify(h)},"n":"${n}","c":"${c}"}`, wrap: send.wrap };
}

test('a question that says something else than one is refused by the seller\'s program', async () => {
  const good = '{"dataset":"a","edition":4,"question":{"buy":"rows","where":[]},"v":1}';
  assert.deepEqual((await openPriceQuestion(await askWith(good), SELLER, [intake])).asked, { dataset: 'a', edition: 4, question: { buy: 'rows', where: [] } });
  for (const wrong of [
    '', 'How much?', 'null', '[]', '{}', ` ${good}`, good.replace('"v":1', '"v":2'), good.replace(',"v":1', ''), good.replace('"v":1', '"v":1,"x":1'), good.replace('"a"', '""'), good.replace('"a"', '["a"]'), good.replace(':4', ':"4"'), good.replace(':4', ':0'),
    good.replace('rows', 'whole'), good.replace('{"buy":"rows","where":[]}', '"rows"'), good.replace('{"buy":"rows","where":[]}', '[]'), good.replace('"a"', `"${'x'.repeat(9000)}"`), '{"edition":4,"dataset":"a","question":{"buy":"rows","where":[]},"v":1}',
  ]) await assert.rejects(openPriceQuestion(await askWith(wrong), SELLER, [intake]), refused('HIRE_QUESTION_FORM'), wrong.slice(0, 60));
});

test('a seller\'s program can\'t give an answer that no buyer would take', async () => {
  const got = await openPriceQuestion((await ask()).send, SELLER, [intake]);
  for (const wrong of [
    null, {}, 'x', { code: 'NO' }, { code: 'constructor' }, { ...COUNT, code: 'DATASET_NO_ROWS' }, { ...COUNT, x: 1 }, { ...COUNT, rows: 0, bytes: 0 }, { ...COUNT, rows: 20001, bytes: 90000 }, { ...COUNT, rows: '80' }, { ...COUNT, bytes: 79 }, { ...COUNT, bytes: 104857601 },
    { ...COUNT, bytes: 1e10 }, { ...COUNT, editionSha256: h64('AB') }, { rows: 80, bytes: 9000 },
  ]) assert.throws(() => sealPriceAnswer(wrong as PriceAnswer, got), refused('HIRE_VALUE', 'answer'), JSON.stringify(wrong));
});

/** An answer with this text in it. */
function answerWith(text: string, { kHire, hash }: { kHire: Uint8Array; hash: string }) {
  const plain = Buffer.alloc(256);
  plain.writeUInt16BE(Buffer.byteLength(text));
  plain.write(text, 2);
  const n = Buffer.alloc(24, 7);
  return `{"n":"${n.toString('base64url')}","c":"${Buffer.from(xchacha20poly1305(keyByHand(kHire, 'j41/v2/answer', hash), n, lp('j41/v2/answer', hash)).encrypt(plain)).toString('base64url')}"}`;
}

test('an answer that can\'t be right is none: nothing of it is used', async () => {
  const { keep } = await ask();
  const open = (wire: unknown, over: object = {}) => openPriceAnswer(wire as string, keep, { question: ROWS, record: { ...RECORD, ...over } });
  const text = (over: object) => JSON.stringify(Object.fromEntries(Object.entries({ ...COUNT, ...over }).sort(([a], [b]) => (a < b ? -1 : 1))));
  assert.deepEqual(open(answerWith(text({}), keep)), COUNT);
  for (const wrong of [
    'x', '{}', '[]', 'null', ` ${text({})}`, JSON.stringify(COUNT), '{"code":"SOMETHING_NEW"}', '{"code":"toString"}', text({ code: 'DATASET_NO_ROWS' }), text({ rows: 0, bytes: 0 }), text({ rows: 0 }), text({ rows: 1.5 }), text({ bytes: 79 }), text({ bytes: '9000' }),
    text({ rows: 101 }), text({ bytes: 700001 }), text({ editionSha256: h64('cd') }), text({ x: 1 }),
  ]) assert.throws(() => open(answerWith(wrong, keep)), refused('HIRE_ANSWER_WRONG'), wrong);
  // What the catalog says of the edition, and what one sale may hold.
  assert.throws(() => open(answerWith(text({}), keep), { rows: 79 }), refused('HIRE_ANSWER_WRONG'));
  const { limit: _, ...endless } = ROWS as any;
  assert.deepEqual(openPriceAnswer(answerWith(text({ rows: 101 }), keep), keep, { question: endless, record: RECORD }).valueOf(), { ...COUNT, rows: 101 });
  assert.throws(() => openPriceAnswer(answerWith(text({ rows: 20001, bytes: 90000 }), keep), keep, { question: endless, record: { ...RECORD, rows: 90000 } }), refused('HIRE_ANSWER_WRONG'));
  assert.throws(() => openPriceAnswer(answerWith(text({ bytes: 104857601 }), keep), keep, { question: ROWS, record: { ...RECORD, bytes: 2e8 } }), refused('HIRE_ANSWER_WRONG'));

  const wire = sealPriceAnswer(COUNT, keep);
  const { n, c } = JSON.parse(wire);
  assert.throws(() => open(wire.replace(c, changed(c))), refused('HIRE_ANSWER_NOT_OPENED'));
  assert.equal(parsePriceAnswer(wire).ct.length, 272);
  for (const wrong of [undefined, null, 5, '', '{}', 'null', '[]', ` ${wire}`, `{"c":"${c}","n":"${n}"}`, wire.replace('}', ',"x":1}'), wire.replace(n, n.slice(4)), wire.replace(c, c.slice(4)), wire.replace(c, `${c}AAAA`)]) {
    assert.throws(() => parsePriceAnswer(wrong as string), refused('HIRE_ANSWER_FORM'), String(wrong).slice(0, 40));
    assert.throws(() => open(wrong), refused('HIRE_ANSWER_FORM'));
  }
});

test('rules/hire-kinds.json: a question and its answers for other programs', async () => {
  const { codes, example } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'hire-kinds.json'), 'utf8')).priceQuestion;
  const { note: _, ...made } = JSON.parse(fs.readFileSync(path.join(__dirname, 'price-question-vectors.json'), 'utf8'));
  assert.deepEqual(example, made);
  assert.deepEqual(codes, PRICE_ANSWERS);
  const h = (s: string) => new Uint8Array(Buffer.from(s, 'hex'));
  const given = (list: string[]) => { const left = [...list]; return (n: number) => { const next = h(left.shift() ?? ''); assert.equal(next.length, n); return next; }; };
  const { seller, intake: { secret, scope, keyId }, question: q, record, answerKey, answers } = example;
  const mine = await generateSealKeys(h(secret), scope);
  assert.equal(hex(mine.pub.keyId), keyId);
  const again = await sealPriceQuestion({ ...q.says, to: seller, intakeKey: mine.pub, random: given(q.random) });
  assert.deepEqual([again.send.packet, hex(again.keep.kHire), again.keep.hash], [q.packet, q.kHire, q.hash]);
  const got = await openPriceQuestion({ packet: q.packet, wrap: q.wrap }, seller, [mine]);
  assert.deepEqual([got.asked, hex(got.kHire), got.hash], [q.says, q.kHire, q.hash]);
  assert.equal(q.key, hex(keyByHand(h(q.kHire), 'j41/v2/question', JSON.parse(q.packet).h.hireNonce)));
  assert.equal(answerKey, hex(keyByHand(h(q.kHire), 'j41/v2/answer', q.hash)));
  assert.ok(answers.length > 3);
  for (const { random, says, text, wire } of answers) {
    assert.equal(sealPriceAnswer(says, got, given(random)), wire);
    assert.deepEqual(openPriceAnswer(wire, { kHire: h(q.kHire), hash: q.hash }, { question: q.says.question, record }), says);
    const { n, c } = JSON.parse(wire);
    assert.equal(filledWith(xchacha20poly1305(h(answerKey), unB64(n), lp('j41/v2/answer', q.hash)).decrypt(unB64(c))), text);
  }
});

test('each code that a seller can answer with has a sentence for the buyer, which says that nothing was ordered', () => {
  assert.deepEqual(Object.keys(PRICE_ANSWERS), ['DATASET_EDITION_CHANGED', 'DATASET_SALE_TOO_LARGE', 'DATASET_SORT_TOO_LARGE', 'DATASET_QUESTION_TOO_SLOW', 'DATASET_NO_ROWS', 'DATASET_QUESTION_INVALID']);
  for (const words of Object.values(PRICE_ANSWERS)) assert.match(words, /^[A-Z].*[Nn]othing was ordered\.$/);
});
