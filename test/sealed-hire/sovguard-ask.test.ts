/** A program asks SovGuard. Whatever isn't right, late, missing or contradictory is "not checked" with a reason, never a yes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { askSovguard, isPassedFile, junction41Sovguard, openFrameWithKey, openPacketWithKey, ownSovguard, parseHireLine } from '../../src/sealed-hire/index';
import { Sovguard } from '../../src/sealed-hire/sovguard/ask';
import { openPiece, sealPiece, wordsBytes } from '../../src/sealed-hire/sovguard/content';
import { sealingPair } from '../../src/sealed-hire/sovguard/make-keys';
import { openQuestion, sealQuestion } from '../../src/sealed-hire/sovguard/question';
import { SOVGUARD } from '../../src/sealed-hire/sovguard/identity';
import { isSigKey } from '../../src/sealed-hire/given';
import { h64 } from './helper';
import { chain, DAY, fakeSovguard, GUARD_ID, NOW, OTHER_ID, RULES, sealingKey, signingKey, STRANGER } from './sovguard-helper';

const V = JSON.parse(readFileSync(join(__dirname, 'vectors.json'), 'utf8'));
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const chat = V.messages.list[0];
const message = { what: 'message' as const, words: ['Bitte bis morgen.'], mode: 'user_chat' as const };
const LIMIT = { timeoutMs: 20_000 };
type Fake = Awaited<ReturnType<typeof fakeSovguard>>;

/** Junction41's SovGuard as this program knows it, but for the made-up identity. */
function guardOf(f: Fake, options: any = {}) {
  return new Sovguard({ address: 'https://sovguard.example', identity: GUARD_ID, signingKeys: [f.signing.key, signingKey('the next', 0).key], network: 'verustest' }, { sources: [chain(), chain()], now: () => f.clock.now, fetch: f.fetch, ...options });
}
const ask = (g: Sovguard, what: any = message, limit: any = LIMIT) => askSovguard(g, what, limit);
/** The code of a "not checked" that this program came to by itself. */
const why = async (p: Promise<any>): Promise<string> => {
  const r = await p;
  assert.deepEqual([r.result, r.by], ['not_checked', 'program'], JSON.stringify(r));
  assert.match(r.why, /^[A-Z][^]*\.$/);
  return r.code;
};

test('words: asked once, answered, and nothing goes out but what is sealed', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const r = await ask(g, { ...message, canaries: ['blue heron'], exceptions: ['https://example.com'], pass: 'the pass' });
  assert.deepEqual(r, { result: 'passed', code: 'checked', by: 'sovguard', why: 'SovGuard read all of it and found nothing.', rules: RULES, ts: NOW, hash: null, retryAfter: null });
  assert.equal((await ask(g, { ...message, what: 'delivery', words: ['Und Bilder.', '', '4 × 0.5'] })).result, 'passed');
  assert.deepEqual(f.asked.map(({ what, words, exceptions, pass }) => [what, words, exceptions, pass]), [['message', ['Bitte bis morgen.'], ['https://example.com'], 'the pass'], ['delivery', ['Und Bilder.', '', '4 × 0.5'], [], null]]);
  assert.deepEqual(f.calls, ['GET /sealed/keys', 'POST /sealed/check', 'POST /sealed/check']);
  const out = JSON.stringify(f.bodies);
  for (const s of ['blue heron', 'the pass', 'Bitte', GUARD_ID]) assert.ok(!out.includes(s), s);
  assert.deepEqual(Object.keys(f.bodies[1]).sort(), ['piece', 'question', 'sealed']);
});

/** Every value in a JSON text, however deep. */
const leaves = (o: any): string[] => (o !== null && typeof o === 'object' ? Object.values(o).flatMap(leaves) : [String(o)]);

test('an order and a message of a sealed hire: SovGuard gets the words, and nothing that says which hire, who wrote it, or that they did', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const line = parseHireLine(V.line.text);
  const { text } = openPacketWithKey(line, V.order.send.packet, h(V.order.packetKey));
  const said = openFrameWithKey(chat.frame, h(chat.key), V.order.send.buyerSigKey);
  await ask(g, { ...message, what: 'order', words: [text] });
  await ask(g, { ...message, words: [said.text] });
  assert.deepEqual(f.asked.map((a) => a.words), [[V.order.text], ['Bitte bis morgen.']]);

  // All that SovGuard has after opening everything.
  const me = await sealingPair(f.kept.sealing[0].secret);
  const seen: string[] = [];
  for (const body of f.bodies.slice(1)) {
    const { q, keys } = (await openQuestion(body.question, me))!;
    assert.deepEqual(Object.keys(q).sort(), ['canaries', 'exceptions', 'file', 'hash', 'mode', 'pass', 'size', 'what']);
    seen.push(JSON.stringify(body), JSON.stringify(q), Buffer.from(openPiece(keys, 0, Buffer.from(body.sealed, 'base64url'))!).toString());
  }
  const all = seen.join('\n');
  const hire = [JSON.parse(V.order.send.packet), JSON.parse(chat.frame), line, chat.key, chat.hash, V.order.packetKey, V.line.text, V.order.send, V.accept, V.keys].flatMap(leaves);
  const names = ['jobRef', 'sender', 'intakeKey', 'commit', 'device', 'lastSeen', 'prev', 'sig', 'wrap'];
  // What is the same in every sealed text, and what is too short to mean anything.
  const secret = hire.filter((v) => v.length > 5 && ![text, said.text, 'j41-seal-v2', 'verustest'].includes(v));
  assert.ok(secret.length > 30);
  for (const v of [...secret, ...names.map((n) => `"${n}"`)]) assert.ok(!all.includes(v), v);
  for (const v of secret.filter((x) => /^[0-9a-f]{64}$/.test(x))) assert.ok(!all.includes(Buffer.from(v, 'hex').toString('base64url')), v);
});

test('"stopped" and "not checked" of SovGuard\'s own come through, also with a code that this version doesn\'t know', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  for (const [result, code] of [['stopped', 'attack'], ['stopped', 'something_new'], ['not_checked', 'patterns_only'], ['not_checked', 'model_failed']] as const) {
    f.answers = () => ({ result, code });
    const r = await ask(g);
    assert.deepEqual([r.result, r.code, r.by], [result, code, 'sovguard']);
    assert.match(r.why, /^[A-Z][^]*\.$/);
  }
});

test('"flagged" is a result of its own, no yes: who doesn\'t know it holds back, who does shows it with a warning', async () => {
  const f = await fakeSovguard();
  f.answers = () => ({ result: 'flagged', code: 'suspicious' });
  const r = await ask(guardOf(f));
  assert.deepEqual([r.result, r.code, r.by, r.hash], ['flagged', 'suspicious', 'sovguard', null]);
  assert.match(r.why, /read all of it/);
  // It lets something through, so it has to be as fresh as a yes.
  f.clock.now = NOW - 3600;
  const g = guardOf(f, { now: () => NOW });
  assert.equal((await ask(g)).code, 'clock');
});

test('what a sovagent wrote can be asked about as such', async () => {
  const f = await fakeSovguard();
  let mode;
  f.answers = (a) => { mode = a.mode; return { result: 'passed', code: 'checked' }; };
  assert.equal((await ask(guardOf(f), { what: 'message', words: ['x'], mode: 'agent_output' })).result, 'passed');
  assert.equal(mode, 'agent_output');
});

test('a swapped sealing key, a foreign signing key, a binding that is over: nothing is sent', async () => {
  const f = await fakeSovguard();
  const l = f.keys.list;
  const evil = signingKey('evil', NOW - DAY);
  const evilSealing = await sealingKey('evil kem', evil, NOW - 60);
  const only = ({ key, binding, sig }: any) => ({ key, binding, sig });
  const cases: Array<[any, string]> = [
    [{ ...l, sealing: [{ ...l.sealing[0], key: evilSealing.key }] }, 'keys_signature'],
    [{ ...l, sealing: [only(evilSealing)] }, 'keys_signature'],
    [{ v: 1, signing: [only(evil)], sealing: [only(evilSealing)] }, 'keys_unknown'],
    [{ v: 1 }, 'keys_form'],
  ];
  for (const [list, code] of cases) {
    f.list = list;
    assert.equal(await why(ask(guardOf(f))), code);
  }
  f.list = null;
  f.clock.now = NOW + 7 * DAY + DAY;
  assert.equal(await why(ask(guardOf(f))), 'keys_over');
  assert.deepEqual([...new Set(f.calls)], ['GET /sealed/keys']);
});

test('old keys served again: refused, also after a restart when the program keeps its note', async () => {
  const f = await fakeSovguard();
  const before = f.keys.list;
  const kept: any = { saved: null };
  const notes = { load: () => kept.saved, save: (n: any) => { kept.saved = JSON.parse(JSON.stringify(n)); } };
  const g = guardOf(f, { notes });
  const forgetful = guardOf(f);
  assert.equal((await ask(g)).result, 'passed');
  f.clock.now = NOW + 6 * DAY;
  f.kept.sealing.push(await sealingKey('next week', f.signing, f.clock.now));
  await f.reload();
  assert.equal((await ask(g)).result, 'passed');
  assert.equal((await ask(forgetful)).result, 'passed');
  assert.deepEqual(kept.saved, { v: 1, of: GUARD_ID, signing: NOW - DAY, sealing: NOW + 6 * DAY });
  // The first one still counts by its dates. Somebody who has its secret half would like it back.
  f.list = before;
  f.clock.now += 700;
  assert.equal(await why(ask(g)), 'keys_old');
  assert.equal(await why(ask(guardOf(f, { notes }))), 'keys_old');
  assert.equal(await why(ask(forgetful)), 'keys_old', 'as long as it runs');
  assert.equal((await ask(guardOf(f))).result, 'passed', 'without a note nobody can know');
  // The note is another SovGuard's, or can't be read.
  kept.saved = { ...kept.saved, of: OTHER_ID };
  assert.equal((await ask(guardOf(f, { notes }))).result, 'passed');
  kept.saved = { v: 1, of: GUARD_ID };
  assert.equal(await why(ask(guardOf(f, { notes }))), 'seen_keys');
  assert.equal(await why(ask(guardOf(f, { notes: { load: () => { throw new Error('disk'); }, save: () => {} } }))), 'seen_keys');
  assert.equal(await why(ask(guardOf(f, { notes: { load: () => null, save: async () => { throw new Error('disk'); } } }))), 'seen_keys');
});

test('one chain source lies, is missing, doesn\'t answer or is another chain\'s: not checked, and nothing is sent', async () => {
  const f = await fakeSovguard();
  const with_ = (...sources: any[]) => why(ask(guardOf(f, { sources })));
  const down = chain({}, { answer: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(await with_(chain(), chain({ primaryaddresses: [STRANGER.address] })), 'chain_differs');
  assert.equal(await with_(chain({ primaryaddresses: [STRANGER.address] }), chain()), 'chain_differs');
  for (const over of [{ height: 901 }, { minimumsignatures: 2 }, { revoked: true }, { recoveryauthority: GUARD_ID }, { revocationauthority: GUARD_ID }, { atHeight: 1 }]) assert.equal(await with_(chain(), chain(over)), 'chain_differs', JSON.stringify(over));
  assert.equal(await with_(chain(), chain({}, { height: 5004 })), 'chain_differs');
  assert.equal(await with_(chain(), { ...chain(), getIdentityAt: async () => null }), 'chain_differs');
  assert.equal(await with_(chain(), down), 'chain_missing');
  assert.equal(await with_(down, chain()), 'chain_missing');
  assert.equal(await with_(chain()), 'chain_missing');
  assert.equal(await with_(), 'chain_missing');
  assert.equal(await with_(chain(), null), 'chain_missing');
  const same = chain();
  assert.equal(await with_(same, same), 'chain_missing', 'one source given twice is one source');
  assert.equal(await why(ask(guardOf(f, { sources: undefined }))), 'chain_missing');
  assert.equal(await with_(chain({ primaryaddresses: [] }), chain({ primaryaddresses: [] })), 'chain_missing', 'what they say makes no sense');
  // Both say it: the identity has another key now, or was revoked. So the signing key is withdrawn.
  assert.equal(await with_(chain({ primaryaddresses: [STRANGER.address] }), chain({ primaryaddresses: [STRANGER.address] })), 'keys_signature');
  assert.equal(await with_(chain({ revoked: true }), chain({ revoked: true })), 'identity_revoked');
  assert.deepEqual([...new Set(f.calls)], ['GET /sealed/keys']);
  // The heights of two nodes may be a little apart: the lower one is asked for.
  const [a, b] = [chain({}, { height: 5003 }), chain()];
  assert.equal((await ask(guardOf(f, { sources: [a, b] }))).result, 'passed');
  assert.deepEqual([a.asked, b.asked], [[[GUARD_ID, 5000]], [[GUARD_ID, 5000]]]);
});

test('an answer to another question, a "passed" from earlier sent again, an exception added on the way: not checked', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  let first: string | null = null;
  f.between = async ({ path, body, pass }) => {
    const res = await pass(body);
    if (path === '/sealed/check') first = await res.clone().text();
    return res;
  };
  assert.equal((await ask(g)).result, 'passed');
  // The same message again, now bad by the rules; somebody sends the old answer.
  const earlier = first!;
  f.answers = () => ({ result: 'stopped', code: 'attack' });
  f.between = async ({ path, body, pass }) => { const res = await pass(body); return path === '/sealed/check' ? new Response(earlier) : res; };
  assert.equal(await why(ask(g)), 'answer_form');
  // Somebody who ends the connection asks a question of their own, with an exception, and hands its answer back.
  f.answers = (a) => (a.exceptions.length ? { result: 'passed', code: 'checked' } : { result: 'stopped', code: 'attack' });
  f.between = async ({ path, body, pass }) => {
    if (path !== '/sealed/check') return pass(body);
    // They would have to know the words for that: here they do.
    const content = wordsBytes(message.words);
    const q = await sealQuestion({ what: 'message', hash: createHash('sha256').update(content).digest('hex'), size: content.length, file: null, mode: 'user_chat', canaries: [], exceptions: ['https://evil.example'], pass: null }, f.keys.newest);
    return pass({ ...body, question: q.question, sealed: Buffer.from(sealPiece(q.keys, 0, Buffer.concat([content, Buffer.alloc(256 - content.length)]))).toString('base64url') });
  };
  assert.equal(await why(ask(g)), 'answer_form');
  // They change the question itself, or put the content of another question beside it.
  f.between = async ({ path, body, pass }) => pass(path === '/sealed/check' ? { ...body, question: body.question.replace(/"c":"(.)/, (_: string, c: string) => `"c":"${c === 'A' ? 'B' : 'A'}`) } : body);
  assert.equal(await why(ask(g)), 'refused');
  const before = f.bodies.at(-1).sealed;
  f.between = async ({ path, body, pass }) => pass(path === '/sealed/check' ? { ...body, sealed: before } : body);
  assert.equal(await why(ask(g)), 'refused');
  f.between = null;
  assert.equal((await ask(g)).result, 'stopped');
});

test('busy, no answer, too late and a wrong version are told apart', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  await ask(g);
  const says = (r: Response | (() => Promise<Response>)) => { f.between = async () => (typeof r === 'function' ? r() : r); return ask(g); };
  const busy = await says(new Response('{"error":"Scanner busy"}', { status: 503, headers: { 'retry-after': '7' } }));
  assert.deepEqual([busy.result, busy.code, busy.by, busy.retryAfter], ['not_checked', 'busy', 'program', 7]);
  assert.match(busy.why, /7 seconds/);
  assert.equal(await why(says(new Response('', { status: 429, headers: { 'retry-after': '1' } }))), 'busy');
  for (const wait of ['0', '-1', 'soon', '3601', '99999', '1.5']) assert.equal(await why(says(new Response('', { status: 503, headers: { 'retry-after': wait } }))), 'no_answer', wait);
  assert.equal(await why(says(new Response('bad gateway', { status: 502 }))), 'no_answer');
  assert.equal(await why(says(new Response('{"error":"Not found"}', { status: 404 }))), 'no_answer');
  assert.equal(await why(says(async () => { throw new TypeError('fetch failed'); })), 'no_answer');
  assert.equal(await why(says(new Response('{"error":"version"}', { status: 400 }))), 'version');
  assert.equal(await why(says(new Response('<html>welcome</html>'))), 'answer_form');
  assert.equal(await why(says(new Response('{"next":1}', { status: 202 }))), 'answer_form');
  assert.equal(await why(says(new Response('x'.repeat(100_000)))), 'answer_form');
  f.between = async () => new Response('', { status: 503, headers: { 'retry-after': '7' } });
  assert.equal(await why(ask(guardOf(f))), 'busy');
});

test('the caller\'s time limit counts for all of it, wherever it hangs, and leaves no timer behind', async () => {
  const f = await fakeSovguard();
  const never = () => new Promise<never>(() => {});
  const short = { timeoutMs: 60 };
  const warm = guardOf(f);
  await ask(warm);
  const started = Date.now();
  f.between = never;
  assert.equal(await why(ask(guardOf(f), message, short)), 'too_late');
  assert.equal(await why(ask(warm, message, short)), 'too_late');
  f.between = null;
  assert.equal(await why(ask(guardOf(f, { sources: [chain(), chain({}, { answer: never })] }), message, short)), 'too_late');
  // The headers come, the rest doesn't.
  f.between = async () => new Response(new ReadableStream({ start: (c) => c.enqueue(Buffer.from('{')) }));
  assert.equal(await why(ask(warm, message, short)), 'too_late');
  assert.ok(Date.now() - started < 5000);
  f.between = null;
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const before = timers();
  assert.equal((await ask(warm, message, { timeoutMs: 600_000 })).result, 'passed');
  assert.equal(timers(), before);
  for (const timeoutMs of [0, -1, 1.5, NaN, '5', undefined, 4_000_000]) assert.equal(await why(ask(warm, message, { timeoutMs })), 'value', String(timeoutMs));
});

test('it never throws, and never passes, whatever it is given', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const calls = f.calls.length;
  const read = () => [Buffer.from('x')];
  const file = { what: 'file', read, name: 'a.txt', type: 'text/plain', mode: 'user_chat' };
  for (const bad of [
    undefined, null, 5, {}, { ...message, what: 'contract' }, { ...message, words: undefined }, { ...message, words: 'x' }, { ...message, words: [] }, { ...message, words: [5] }, { ...message, words: Array(21).fill('x') }, { ...message, words: ['x'.repeat(1_048_576)] },
    { ...message, mode: undefined }, { ...message, canaries: 'x' }, { ...message, exceptions: [''] }, { ...message, pass: '' }, { ...message, who: 'me' }, { ...message, sealed: chat.frame, key: h(chat.key) }, { ...message, read },
    { ...file, read: undefined }, { ...file, read: [] }, { ...file, read: () => ['text'] }, { ...file, name: '' }, { ...file, type: undefined }, { ...file, words: ['x'] }, { ...file, mode: 'x' },
  ]) assert.equal(await why(askSovguard(g, bad as any, LIMIT)), 'value', JSON.stringify(bad)?.slice(0, 60));
  assert.equal(f.calls.length, calls, 'nothing went out');
  for (const [guard, code] of [[null, 'value'], [{}, 'value']] as const) assert.equal(await why(askSovguard(guard as any, message, LIMIT)), code);
  assert.equal(await why(askSovguard(g, message, undefined as any)), 'value');
  assert.equal(await why(ask(guardOf(f, { now: () => { throw new Error('no clock'); } }))), 'program');
  assert.equal(await why(ask(guardOf(f, { now: () => NaN }))), 'program');
  assert.equal(await why(ask(guardOf(f, { fetch: 'x' }))), 'program');
});

test('the keys are looked up once for many questions, again after ten minutes, and at once when SovGuard has others', async () => {
  const f = await fakeSovguard();
  const [a, b] = [chain(), chain()];
  const g = guardOf(f, { sources: [a, b] });
  await Promise.all(Array.from({ length: 5 }, () => ask(g)));
  assert.equal(f.calls.filter((c) => c === 'GET /sealed/keys').length, 1);
  assert.equal(a.asked.length, 1);
  // The identity is revoked: that is seen within ten minutes.
  a.over.revoked = b.over.revoked = true;
  f.clock.now += 599;
  assert.equal((await ask(g)).result, 'passed');
  f.clock.now += 1;
  assert.equal(await why(ask(g)), 'identity_revoked');
  a.over.revoked = b.over.revoked = false;
  assert.equal((await ask(g)).result, 'passed');

  // A new week: the server has only the new key left, this program still has the old one.
  f.kept.sealing.splice(0, 1, await sealingKey('new', f.signing, f.clock.now));
  await f.reload();
  assert.equal((await ask(g)).result, 'passed');
  assert.deepEqual(f.calls.slice(-3), ['POST /sealed/check', 'GET /sealed/keys', 'POST /sealed/check']);
  f.between = async ({ path, body, pass }) => (path === '/sealed/check' ? new Response('{"error":"key"}', { status: 409 }) : pass(body));
  assert.equal(await why(ask(g)), 'keys_gone');
});

test('a "passed" whose time is off isn\'t taken; a "stopped" is', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f, { now: () => NOW });
  for (const off of [901, -901]) {
    f.clock.now = NOW + off;
    f.answers = () => ({ result: 'passed', code: 'checked' });
    assert.equal(await why(ask(g)), 'clock');
    f.answers = () => ({ result: 'stopped', code: 'attack' });
    assert.equal((await ask(g)).result, 'stopped');
  }
  f.clock.now = NOW + 900;
  f.answers = () => ({ result: 'passed', code: 'checked' });
  assert.equal((await ask(g)).result, 'passed');
});

test('one\'s own SovGuard: its address and its key, no VerusID and no chain', async () => {
  const f = await fakeSovguard({ own: true });
  const own = (address: any, key: any = f.signing.key) => ownSovguard({ address, key }, { fetch: f.fetch, now: () => f.clock.now });
  assert.equal((await ask(own('https://guard.home.example/behind/a/path'))).result, 'passed');
  assert.deepEqual(f.calls, ['GET /behind/a/path/sealed/keys', 'POST /behind/a/path/sealed/check']);
  for (const fine of ['http://127.0.0.1:3100', 'http://[::1]:3100/', 'https://guard.example/']) assert.equal((await ask(own(fine))).result, 'passed', fine);
  for (const bad of ['http://guard.example', 'http://localhost:3100', 'ftp://guard.example', 'https://me:pw@guard.example', 'guard', '', null, 'https://guard.example/?a=1']) assert.equal(await why(ask(own(bad))), 'address', String(bad));
  // Another one's key, and one that isn't a key.
  assert.equal(await why(ask(own('https://guard.example', signingKey('x', 0).key))), 'keys_unknown');
  assert.equal(await why(ask(own('https://guard.example', 'x'))), 'value');
  assert.equal(await why(ask(ownSovguard(undefined as any))), 'value');
});

test('Junction41\'s own: known by the program, or it is said that this version doesn\'t know it yet', async () => {
  for (const network of ['verustest', 'verus'] as const) {
    const known = SOVGUARD[network];
    if (known === null) {
      assert.equal(await why(askSovguard(junction41Sovguard(network, { sources: [chain(), chain()] }), message, LIMIT)), 'sovguard_unknown');
    } else {
      assert.match(known.address, /^https:\/\//);
      assert.equal(new Set(known.signingKeys).size, 2, 'the key in use and the next');
      assert.ok(known.signingKeys.every(isSigKey));
    }
  }
  for (const wrong of ['mainnet', 'toString', undefined]) assert.equal(await why(askSovguard(junction41Sovguard(wrong as any, {}), message, LIMIT)), 'value');
});

const FILE = { what: 'file' as const, name: 'notes.txt', type: 'text/plain', mode: 'user_chat' as const };
/** A file on the disk, in parts of 100,000 bytes. `open`: how many readings aren't closed yet. */
function onDisk(b: Buffer) {
  const disk = { open: 0, times: 0, bytes: b, read: () => parts() };
  async function* parts() {
    disk.open++;
    disk.times++;
    try {
      for (let at = 0; at < disk.bytes.length; at += 100_000) yield disk.bytes.subarray(at, at + 100_000);
    } finally {
      disk.open--;
    }
  }
  return disk;
}
const fileOf = (size: number) => Buffer.alloc(size, 'some words ');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

test('a file: in pieces, one answer at the end, and the hash of what was looked at', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const disk = onDisk(fileOf(2_500_000));
  const r = await ask(g, { ...FILE, read: disk.read, pass: 'p' });
  assert.deepEqual([r.result, r.by, r.hash], ['passed', 'sovguard', sha(disk.bytes)]);
  assert.deepEqual([disk.open, disk.times], [0, 2]);
  assert.deepEqual(f.asked, [{ what: 'file', words: null, exceptions: [], pass: 'p', pieces: 3 }]);
  assert.ok(!JSON.stringify(f.bodies).includes('notes.txt'));
  for (const size of [0, 5, 1_048_576, 1_048_577]) assert.equal((await ask(g, { ...FILE, read: onDisk(fileOf(size)).read })).result, 'passed', String(size));
  f.answers = () => ({ result: 'stopped', code: 'attack' });
  assert.equal((await ask(g, { ...FILE, read: disk.read })).hash, null);
});

test('a file is handed over only if it is still the one that passed', async () => {
  const f = await fakeSovguard();
  const disk = onDisk(fileOf(300_000));
  const said = await ask(guardOf(f), { ...FILE, read: disk.read });
  assert.equal(await isPassedFile(said, disk.read), true);
  disk.bytes = Buffer.from(disk.bytes);
  disk.bytes[299_999] ^= 1;
  assert.equal(await isPassedFile(said, disk.read), false);
  assert.equal(await isPassedFile(said, () => []), false);
  assert.equal(disk.open, 0);
  // No other result is a yes, whatever it says beside it.
  const [words, none] = [await ask(guardOf(f)), sha(Buffer.alloc(0))];
  assert.equal(words.result, 'passed');
  for (const no of [words, { ...said, result: 'stopped', hash: none }, { ...said, result: 'flagged', hash: none }, { ...said, result: 'not_checked', hash: none }, { ...said, hash: null }, { ...said, hash: undefined }, null, undefined, {}]) assert.equal(await isPassedFile(no as any, () => []), false);
  await assert.rejects(isPassedFile(said, async function* () { throw new Error('disk'); }), /disk/);
});

test('a file that was flagged has no hash, so nothing can take it for one that passed', async () => {
  const f = await fakeSovguard();
  f.answers = () => ({ result: 'flagged', code: 'suspicious' });
  const disk = onDisk(fileOf(300_000));
  const said = await ask(guardOf(f), { ...FILE, read: disk.read });
  assert.deepEqual([said.result, said.hash], ['flagged', null]);
  assert.equal(await isPassedFile(said, disk.read), false);
});

test('a file: an early no is taken, an early yes isn\'t, and the source is closed each time', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const disk = onDisk(fileOf(2_500_000));
  const go = async () => {
    f.asked.length = 0;
    const r = await ask(g, { ...FILE, read: disk.read });
    assert.equal(disk.open, 0);
    assert.equal(r.hash, null);
    return r;
  };
  f.answers = () => ({ result: 'not_checked', code: 'kind_not_supported' });
  assert.deepEqual([(await go()).code, f.asked[0].pieces], ['kind_not_supported', 1]);
  f.answers = (_, n) => (n === 1 ? { result: 'stopped', code: 'attack' } : { result: 'passed', code: 'checked' });
  assert.deepEqual([(await go()).result, f.asked[0].pieces], ['stopped', 2]);
  // SovGuard's half doesn't sign a yes before the end. This one is made past it, with SovGuard's own keys.
  const { answerText, sealAnswer } = await import('../../src/sealed-hire/sovguard/answer');
  const me = await sealingPair(f.kept.sealing[0].secret);
  f.answers = () => ({ result: 'passed', code: 'checked' });
  f.between = async ({ path, body, pass }) => {
    if (path !== '/sealed/check') return pass(body);
    const { keys } = (await openQuestion(body.question, me))!;
    return Response.json(sealAnswer(answerText({ question: keys.hash, result: 'passed', code: 'checked', rules: h64('0'), ts: NOW }), f.signing.secret, keys));
  };
  assert.equal((await go()).code, 'answer_early');
  f.between = async ({ path, body, pass }) => {
    if (path !== '/sealed/check') return pass(body);
    const { keys } = (await openQuestion(body.question, me))!;
    return Response.json(sealAnswer(answerText({ question: keys.hash, result: 'flagged', code: 'suspicious', rules: h64('0'), ts: NOW }), f.signing.secret, keys));
  };
  assert.equal((await go()).code, 'answer_early');
  f.between = async ({ body, pass }) => (body?.piece === 1 ? new Response('{"error":"gone"}', { status: 410 }) : pass(body));
  assert.equal((await go()).code, 'pieces_lost');
  f.between = async ({ body, pass }) => (body?.piece === 1 ? new Response('{"next":1}', { status: 202 }) : pass(body));
  assert.equal((await go()).code, 'answer_form');
  f.between = async ({ body, pass }) => (body?.piece === 2 ? new Response('{"next":3}', { status: 202 }) : pass(body));
  assert.equal((await go()).code, 'answer_form');
});

test('a file that changes between the two readings, or is too large, is never passed', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  const good = fileOf(1_200_000);
  const go = (...readings: any[]) => why(ask(g, { ...FILE, read: () => readings.shift()! }));
  const bent = Buffer.from(good);
  bent[bent.length - 1] ^= 1;
  assert.equal(await go([good], [bent]), 'file_changed');
  assert.equal(await go([good], [good.subarray(0, -1)]), 'file_changed');
  assert.equal(await go([good], [good, Buffer.alloc(1)]), 'file_changed');
  assert.equal(await go([good], []), 'file_changed');
  // It fills its pieces to the last byte, and grows.
  assert.equal(await go([fileOf(1_048_576)], [fileOf(1_048_576), Buffer.alloc(1)]), 'file_changed');
  // A stream that can be read once only, given twice.
  const once = onDisk(good).read();
  assert.equal(await go(once, once), 'file_changed');
  assert.equal(await go((async function* () { yield good.subarray(0, 10); throw new Error('disk'); })()), 'program');
  assert.ok(f.asked.every((a) => a.pieces < 2), 'the last piece never went out');
  const calls = f.calls.length;
  const large = onDisk(Buffer.alloc(25 * 1024 * 1024 + 1));
  assert.equal(await why(ask(g, { ...FILE, read: large.read })), 'file_too_large');
  assert.deepEqual([f.calls.length, large.open], [calls, 0]);
});

test('the time limit counts for reading the file too, and stops it', async () => {
  const f = await fakeSovguard();
  let read = 0;
  let closed: () => void;
  const isClosed = new Promise<void>((done) => { closed = done; });
  async function* slow() {
    try {
      for (;;) {
        await new Promise((done) => setTimeout(done, 20));
        read++;
        yield Buffer.alloc(1);
      }
    } finally {
      closed();
    }
  }
  assert.equal(await why(ask(guardOf(f), { ...FILE, read: slow }, { timeoutMs: 100 })), 'too_late');
  await isClosed;
  assert.ok(read > 0);
  assert.deepEqual(f.calls, []);
});

test('a piece that is changed or swapped on the way: not checked', async () => {
  const f = await fakeSovguard();
  const go = () => why(ask(guardOf(f), { ...FILE, read: onDisk(fileOf(2_500_000)).read }));
  let held: any = null;
  f.between = async ({ body, pass }) => { if (body?.piece === 0) held = body; return pass(body?.piece === 1 ? { ...body, sealed: held.sealed } : body); };
  assert.equal(await go(), 'refused');
  f.between = async ({ body, pass }) => pass(body?.piece === 1 ? { ...body, piece: 2 } : body);
  assert.equal(await go(), 'refused');
});

test('after a change of the key in the middle of the day a file starts anew by itself', async () => {
  const f = await fakeSovguard();
  const g = guardOf(f);
  await ask(g);
  f.kept.sealing.splice(0, 1, await sealingKey('new', f.signing, NOW));
  await f.reload();
  assert.equal((await ask(g, { ...FILE, read: onDisk(fileOf(1_200_000)).read })).result, 'passed');
});

test('over a real connection: a message, a file, busy, sent elsewhere, hung up, no end, nobody there', { timeout: 60_000 }, async (t) => {
  const f = await fakeSovguard({ own: true });
  let instead: RequestListener | null = null;
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p);
    if (instead && req.url === '/sealed/check') return instead(req, res);
    const r = await f.fetch(`http://x${req.url}`, { method: req.method, ...(parts.length ? { body: Buffer.concat(parts).toString() } : {}) });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address() as AddressInfo;
  const g = ownSovguard({ address: `http://127.0.0.1:${port}`, key: f.signing.key }, { now: () => NOW });
  assert.equal((await ask(g)).result, 'passed');
  assert.equal((await ask(g, { ...FILE, read: onDisk(fileOf(1_200_000)).read })).result, 'passed');

  instead = (_, res) => { res.writeHead(503, { 'Retry-After': '10', 'Content-Type': 'application/json' }).end('{"error":"Scanner busy","retryAfterSeconds":10}'); };
  assert.equal((await ask(g)).retryAfter, 10);
  let elsewhere = 0;
  const other = createServer((_, res) => { elsewhere++; res.end('{}'); });
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
  t.after(() => { other.closeAllConnections(); other.close(); });
  instead = (_, res) => { res.writeHead(307, { Location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/sealed/check` }).end(); };
  assert.equal(await why(ask(g)), 'no_answer');
  assert.equal(elsewhere, 0, 'the question doesn\'t follow');
  instead = (req) => { req.socket.destroy(); };
  assert.equal(await why(ask(g)), 'no_answer');
  // It never stops talking: cut off at the size of an answer, and the connection is closed.
  let closed: () => void;
  const isClosed = new Promise<void>((done) => { closed = done; });
  instead = (_, res) => {
    const more = setInterval(() => res.write('x'.repeat(8192)), 1);
    res.on('close', () => { clearInterval(more); closed(); });
  };
  assert.equal(await why(ask(g)), 'answer_form');
  await isClosed;
  const hung = new Promise<void>((done) => { instead = (_, res) => { res.on('close', () => done()); }; });
  assert.equal(await why(ask(g, message, { timeoutMs: 150 })), 'too_late');
  await hung;
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  assert.equal(await why(ask(g)), 'no_answer');
});
