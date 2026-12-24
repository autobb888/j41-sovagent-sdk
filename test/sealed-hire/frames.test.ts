/** Messages of a sealed hire: sealed, opened once, counted, and shown with proof. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { inspect } from 'node:util';
import { ed25519 } from '@noble/curves/ed25519';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import {
  buildDeliver, buildDispute, checkDeliverParts, checkDisputeParts, HIRE_KINDS, HireFrames, hireFrameHash, jobKeys, openFrameWithKey, parseHireFrame, verifyShown, type FrameStore, type HireKind, type HireRole,
} from '../../src/sealed-hire/index';
import { encodeHireFrame, frameDigest, frameHeaderBytes, type HireFrameHeader } from '../../src/sealed-hire/format/index';
import { deriveDirectionKeys, encodeFrame, sealFrame } from '../../src/crypto/seal-v2/index';
import { hkdf32, lp, pad, utf8Bytes } from '../../src/crypto/seal-v2/primitives';
import { changed, fixedRandom, h64, hex, refused } from './helper';

const REF = h64('ab');
const KEYS = jobKeys(fixedRandom('kHire')(32), fixedRandom('s')(32), REF);
const SIGN = { buyer: fixedRandom('sign-buyer')(32), seller: fixedRandom('sign-seller')(32) };
const pub = (role: HireRole) => Buffer.from(ed25519.getPublicKey(SIGN[role])).toString('base64url');
const HIRE = { ref: REF, buyerSigKey: pub('buyer'), sellerSigKey: pub('seller') };

/** A folder on a slow disk with a lock: what is saved goes through JSON, one change after the other. */
class Folder implements FrameStore {
  saved: string | null = null;
  fail = false;
  private queue: Promise<unknown> = Promise.resolve();

  update<T>(change: (saved: unknown) => { state: any; result: T }): Promise<T> {
    const run = this.queue.then(async () => {
      await new Promise((r) => setImmediate(r));
      const { state, result } = change(this.saved === null ? null : JSON.parse(this.saved));
      if (this.fail) throw new Error('disk full');
      this.saved = JSON.stringify(state);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function side(role: HireRole, store: FrameStore = new Folder(), more: object = {}) {
  let t = 1766470000;
  return new HireFrames({ keys: KEYS, role, signSecret: SIGN[role], otherSigKey: pub(role === 'buyer' ? 'seller' : 'buyer'), store, now: () => t++, ...more });
}
/** Opens a message and does what it says. */
async function take(who: HireFrames, frame: string) {
  const got = await who.open(frame);
  assert.equal(await who.done(got.hash), true);
  return got;
}
const counts = async (who: HireFrames) => { const { missing, notSeen } = await who.status(); return { missing, notSeen }; };
const pair = () => ({ buyer: side('buyer'), seller: side('seller') });
/** What has to go with the words of some kinds. */
const ABOUT: Partial<Record<HireKind, object>> = {
  extension_reason: { amount: 1.5, currency: 'VRSCTEST' }, budget_reason: { amount: '0', currency: 'VRSCTEST' }, rejection_reason: { delivery: h64('78') },
};
const header = (frame: string) => parseHireFrame(frame).header;

/** A frame made by hand, for what a program with the right keys but bad intentions could send. */
function byHand(from: HireRole, h: Partial<HireFrameHeader>, content: string | Uint8Array, wrong: { commit?: string } = {}) {
  const k = fixedRandom('by-hand')(32);
  const bytes = typeof content === 'string' ? utf8Bytes(content) : content;
  const full = {
    jobRef: REF, sender: from, device: 'handmade0000', seq: 0, lastSeen: [], prev: REF, kind: 'chat', ts: 1766470000,
    commit: wrong.commit ?? createHmac('sha256', k).update(lp(utf8Bytes('j41/v2/frank'), bytes)).digest('hex'), ...h,
  } as HireFrameHeader;
  const key = hkdf32('j41/v2/msg', from === 'buyer' ? KEYS.b2s : KEYS.s2b, lp(frameHeaderBytes(full)));
  const nonce = fixedRandom('nonce')(24);
  const ct = xchacha20poly1305(key, nonce, frameHeaderBytes(full)).encrypt(pad(Buffer.concat([k, bytes])));
  return { frame: encodeHireFrame({ header: full, nonce, ct, sig: ed25519.sign(frameDigest(full, nonce, ct), SIGN[from]) }), k };
}

test('each kind of message arrives as it was written, and nothing of it is seen on the way', async () => {
  const { buyer, seller } = pair();
  for (const kind of HIRE_KINDS.filter((k) => k !== 'file')) {
    const [from, to] = kind === 'delivery' ? [seller, buyer] : [buyer, seller];
    const text = `\ufeffGeheim: ${kind} \u{1F600}\r\n`;
    const { frame, hash, commit } = await from.seal(kind, text, ABOUT[kind]);
    assert.ok(!frame.includes('Geheim') && !frame.includes(Buffer.from('Geheim').toString('base64url')) && !frame.includes(createHash('sha256').update(text).digest('hex')));
    assert.equal(hash, createHash('sha256').update(frame).digest('hex'));
    assert.equal(hash, hireFrameHash(frame));
    assert.equal(commit, header(frame).commit);
    const got = await to.open(frame);
    assert.deepEqual([got.kind, got.text, got.missing, got.broken, got.oldCopy, got.sender, got.hash], [kind, text, 0, false, false, kind === 'delivery' ? 'seller' : 'buyer', hash]);
  }
});

test('what a message says from outside, letter for letter', async () => {
  const { buyer, seller } = pair();
  const first = await seller.seal('chat', 'one');
  await buyer.open(first.frame);
  const { frame } = await buyer.seal('chat', 'two');
  const h = header(frame);
  assert.match(h.device, /^[A-Za-z0-9_-]{12}$/);
  assert.ok(frame.startsWith(`{"h":{"v":2,"suite":"j41-seal-v2","jobRef":"${REF}","sender":"buyer","device":"${h.device}","seq":0,"lastSeen":["${header(first.frame).device}:0"]`
    + `,"prev":"${REF}","commit":"${h.commit}","kind":"chat","ts":1766470000},"n":"`));
  const next = await buyer.seal('chat', 'three');
  assert.equal(header(next.frame).seq, 1);
  assert.equal(header(next.frame).prev, hireFrameHash(frame));
  assert.equal(header(next.frame).device, h.device);
});

test('the length of a short text isn\'t seen, and the same text twice gives two different messages', async () => {
  const { buyer } = pair();
  const [a, b, c] = [await buyer.seal('chat', ''), await buyer.seal('chat', 'x'.repeat(200)), await buyer.seal('chat', 'x'.repeat(200))];
  const size = (f: string) => parseHireFrame(f).ct.length;
  assert.equal(size(a.frame), size(b.frame));
  assert.notEqual(b.commit, c.commit);
});

test('a message is given again until it is marked done, and never after that', async () => {
  const folder = new Folder();
  const buyer = side('buyer');
  const seller = side('seller', folder);
  const [one, two] = [await buyer.seal('chat', 'Kirschbaum'), await buyer.seal('chat', 'two')];
  const first = await seller.open(one.frame);
  assert.deepEqual([first.repeated, first.commit, (await seller.status()).opened], [false, one.commit, [one.hash]]);
  // The program stopped before it did what the message says, and loads the history again.
  const again = await side('seller', folder).open(one.frame);
  assert.deepEqual(again, { ...first, repeated: true });
  assert.equal(await seller.done(one.hash), true);
  assert.equal(await seller.done(one.hash), false);
  for (const who of [seller, side('seller', folder)]) await assert.rejects(who.open(one.frame), refused('HIRE_FRAME_DONE', undefined, ['Kirschbaum']));
  assert.deepEqual((await seller.status()).opened, []);
  assert.equal((await take(seller, two.frame)).missing, 0);
  for (const f of [one, two]) await assert.rejects(seller.open(f.frame), refused('HIRE_FRAME_DONE'));
  assert.equal(await seller.done(h64('99')), false);
  // The history can be read again as often as somebody wants, from both sides.
  for (const who of [seller, buyer]) assert.deepEqual([one, two].map((f) => who.read(f.frame).text), ['Kirschbaum', 'two']);
});

test('what was missing before a message is still said when it is given again', async () => {
  const { buyer, seller } = pair();
  const f = [await buyer.seal('chat', '0'), await buyer.seal('chat', '1'), await buyer.seal('chat', '2')];
  await seller.seal('chat', 'not seen');
  const got = await seller.open(f[2].frame);
  assert.deepEqual([got.missing, got.unseen], [2, 1]);
  await take(seller, f[0].frame);
  assert.deepEqual(await seller.open(f[2].frame), { ...got, repeated: true });
});

test('messages that don\'t come are counted, and one that comes late is still opened, once', async () => {
  const { buyer, seller } = pair();
  const f = [];
  for (let i = 0; i < 7; i++) f.push((await buyer.seal('chat', `no ${i}`)).frame);
  assert.equal((await take(seller, f[0])).missing, 0);
  const four = await take(seller, f[4]);
  assert.deepEqual([four.text, four.missing, four.broken], ['no 4', 3, false]);
  assert.deepEqual(await counts(seller), { missing: 3, notSeen: 0 });
  assert.equal((await take(seller, f[5])).missing, 0);
  const two = await take(seller, f[2]);
  assert.deepEqual([two.text, two.missing, two.broken], ['no 2', 0, false]);
  assert.equal((await seller.status()).missing, 2);
  await assert.rejects(seller.open(f[2]), refused('HIRE_FRAME_DONE'));
  assert.equal((await take(seller, f[1])).broken, false);
  assert.equal((await take(seller, f[3])).broken, false);
  assert.deepEqual(await counts(seller), { missing: 0, notSeen: 0 });
  for (const again of f.slice(0, 6)) await assert.rejects(seller.open(again), refused('HIRE_FRAME_DONE'));
  // The first ones of a device that nobody has heard of.
  assert.equal((await side('seller').open(f[6])).missing, 6);
});

test('a last message that is held back shows as not yet seen by the other side', async () => {
  const { buyer, seller } = pair();
  const [one, two, three] = [await buyer.seal('chat', '1'), await buyer.seal('chat', '2'), await buyer.seal('chat', '3')];
  assert.equal((await buyer.status()).notSeen, 3);
  await seller.open(one.frame);
  await buyer.open((await seller.seal('chat', 'got it')).frame);
  assert.deepEqual(await counts(buyer), { missing: 0, notSeen: 2 });
  // With a hole before it, a message isn't reported: what is reported came without a hole.
  await seller.open(three.frame);
  await buyer.open((await seller.seal('chat', 'and?')).frame);
  assert.equal((await buyer.status()).notSeen, 2);
  await seller.open(two.frame);
  await buyer.open((await seller.seal('chat', 'now all')).frame);
  assert.equal((await buyer.status()).notSeen, 0);
});

test('two programs of one side don\'t disturb each other: each with a folder of its own, and both in one', async () => {
  const buyer = side('buyer');
  const [worker, command] = [side('seller'), side('seller')];
  const [w1, c1, w2, c2] = [await worker.seal('chat', 'w1'), await command.seal('chat', 'c1'), await worker.seal('chat', 'w2'), await command.seal('chat', 'c2')];
  assert.notEqual(header(w1.frame).device, header(c1.frame).device);
  for (const [f, text] of [[c1, 'c1'], [w1, 'w1'], [w2, 'w2'], [c2, 'c2']] as const) {
    const got = await buyer.open(f.frame);
    assert.deepEqual([got.text, got.missing, got.broken], [text, 0, false]);
  }
  await worker.open((await buyer.seal('chat', 'to both')).frame);
  assert.equal((await worker.status()).notSeen, 0);

  const folder = new Folder();
  const [a, b] = [side('seller', folder), side('seller', folder)];
  const sent = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).seal('chat', String(i))));
  assert.deepEqual(sent.map((f) => header(f.frame).seq).sort((x, y) => x - y), Array.from({ length: 20 }, (_, i) => i));
  assert.equal(new Set(sent.map((f) => header(f.frame).device)).size, 1);
  const inOrder = [...sent].sort((x, y) => header(x.frame).seq - header(y.frame).seq);
  for (const f of inOrder) assert.deepEqual([(await buyer.open(f.frame)).missing], [0]);
});

test('a program goes on where it stopped, and one that has lost its notes takes a new device', async () => {
  const folder = new Folder();
  const buyer = side('buyer');
  const first = await side('seller', folder).seal('chat', '1');
  const second = await side('seller', folder).seal('chat', '2');
  assert.deepEqual([header(second.frame).seq, header(second.frame).device], [1, header(first.frame).device]);
  folder.saved = null;
  const third = await side('seller', folder).seal('chat', '3');
  assert.equal(header(third.frame).seq, 0);
  assert.notEqual(header(third.frame).device, header(first.frame).device);
  for (const f of [first, second, third]) assert.equal((await buyer.open(f.frame)).missing, 0);
});

test('nothing goes out before it is noted, and a message that wasn\'t sent is still there after a restart', async () => {
  const folder = new Folder();
  const seller = side('seller', folder);
  folder.fail = true;
  await assert.rejects(seller.seal('chat', 'lost'), /disk full/);
  folder.fail = false;
  const [one, two] = [await seller.seal('chat', '1'), await seller.seal('chat', '2')];
  assert.equal(header(one.frame).seq, 0);
  assert.deepEqual(await side('seller', folder).unsent(), [one.frame, two.frame]);
  await seller.sent(one.frame);
  await seller.sent(one.frame);
  assert.deepEqual(await side('seller', folder).unsent(), [two.frame]);
});

/** The seller wrote 5 messages; their folder comes back as it was after 2. */
async function restored() {
  const folder = new Folder();
  const buyer = side('buyer');
  const seller = side('seller', folder);
  const frames = [];
  let copy = '';
  for (let i = 0; i < 5; i++) {
    const f = await seller.seal('chat', `s${i}`);
    frames.push(f.frame);
    await take(buyer, f.frame);
    if (i === 1) copy = folder.saved!;
  }
  folder.saved = copy;
  return { buyer, seller: side('seller', folder), frames, device: header(frames[0]).device };
}

test('back from an old copy: the other side\'s next message shows it, and a new device writes on', async () => {
  const { buyer, seller, frames, device } = await restored();
  const mine = await seller.seal('chat', 'written since then');
  assert.deepEqual([header(mine.frame).seq, header(mine.frame).device], [2, device]);
  const got = await seller.open((await buyer.seal('chat', 'hello?')).frame);
  assert.deepEqual([got.text, got.oldCopy, got.again], ['hello?', true, [hireFrameHash(frames[0]), hireFrameHash(frames[1]), mine.hash]]);
  // All that isn't known to have come has to go out once more. What did come after all is known by its commit.
  const again = await seller.sealAgain(mine.frame);
  assert.deepEqual([header(again.frame).seq, header(again.frame).device === device], [0, false]);
  assert.equal((await take(buyer, again.frame)).text, 'written since then');
  const twice = await seller.sealAgain(frames[1]);
  assert.deepEqual((await seller.status()).again, [hireFrameHash(frames[0])]);
  await assert.rejects(buyer.open(twice.frame), refused('HIRE_FRAME_DONE', undefined, ['s1']));
  // Said once, but what is left to do stays.
  const next = await seller.open((await buyer.seal('chat', 'fine')).frame);
  assert.deepEqual([next.oldCopy, next.again, next.missing], [false, [hireFrameHash(frames[0])], 0]);
});

test('back from an old copy: its own messages, as Junction41 has them, show it too', async () => {
  const { buyer, seller, frames, device } = await restored();
  assert.deepEqual(await seller.noteOwn(frames[1]), { oldCopy: false, again: [] });
  assert.deepEqual(await seller.noteOwn(frames[4]), { oldCopy: true, again: [] });
  assert.deepEqual(await seller.noteOwn(frames[4]), { oldCopy: false, again: [] });
  const f = await seller.seal('chat', 'here again');
  assert.notEqual(header(f.frame).device, device);
  assert.equal((await buyer.open(f.frame)).text, 'here again');
  await assert.rejects(seller.noteOwn((await buyer.seal('chat', 'x')).frame), refused('HIRE_FRAME_SIGNATURE'));
});

test('back from an old copy: one that Junction41 has another message for is named, wherever it stands', async () => {
  const { seller, frames } = await restored();
  const [two, three] = [await seller.seal('chat', 'new 2'), await seller.seal('chat', 'new 3')];
  assert.deepEqual(await seller.noteOwn(frames[2]), { oldCopy: true, again: [two.hash] });
  assert.deepEqual(await seller.noteOwn(frames[3]), { oldCopy: false, again: [two.hash, three.hash] });
  await seller.sealAgain(two.frame);
  await seller.sealAgain(three.frame);
  assert.deepEqual(await seller.noteOwn(frames[3]), { oldCopy: false, again: [] }, 'and not once more');
  assert.equal((await seller.status()).notSeen, 4, 'the first two and the two that were sealed again');
});

test('back from an old copy without a sign of it: the number is taken, and the same text goes out under a new device', async () => {
  const { buyer, seller, device } = await restored();
  const taken = await seller.seal('chat', 'here again');
  assert.deepEqual([header(taken.frame).seq, header(taken.frame).device], [2, device]);
  await assert.rejects(buyer.open(taken.frame), refused('HIRE_FRAME_AGAIN', undefined, ['here again']));
  const again = await seller.sealAgain(taken.frame);
  assert.notEqual(header(again.frame).device, device);
  assert.equal(again.commit, taken.commit, 'a dispute that names it needn\'t be signed anew');
  assert.notEqual(again.hash, taken.hash);
  assert.deepEqual([(await buyer.open(again.frame)).text], ['here again']);
  assert.ok(!(await seller.unsent()).includes(taken.frame));
  assert.ok((await seller.unsent()).includes(again.frame));
  // The buyer says that two had one number. By now this one was sealed again, so it isn't named once more.
  const told = await seller.open((await buyer.seal('chat', 'got it')).frame);
  assert.deepEqual([told.oldCopy, told.again.includes(taken.hash), told.again.length], [false, false, 2]);
  // Two that were refused end up on one new device, one after the other.
  const { seller: s2, buyer: b2 } = await restored();
  const [x, y] = [await s2.seal('chat', 'x'), await s2.seal('chat', 'y')];
  const [x2, y2] = [await s2.sealAgain(x.frame), await s2.sealAgain(y.frame)];
  assert.deepEqual([header(x2.frame).seq, header(y2.frame).seq, header(x2.frame).device === header(y2.frame).device], [0, 1, true]);
  assert.deepEqual([(await b2.open(x2.frame)).text, (await b2.open(y2.frame)).text], ['x', 'y']);
  await assert.rejects(s2.sealAgain((await b2.seal('chat', 'not mine')).frame), refused('HIRE_FRAME_SIGNATURE'));
});

test('back from an old copy, and nobody refuses the number: the other side says so with its next message', async () => {
  const { buyer, seller, frames } = await restored();
  // As many as the other side has already, so that no number is higher than the ones known here.
  const sent = [await seller.seal('chat', 'new 2'), await seller.seal('chat', 'new 3'), await seller.seal('chat', 'new 4')];
  for (const f of [...sent, sent[0]]) await assert.rejects(buyer.open(f.frame), refused('HIRE_FRAME_AGAIN'));
  const reply = await buyer.seal('chat', 'still there?');
  assert.deepEqual(header(reply.frame).lastSeen, [`${header(frames[0]).device}:2147483647`]);
  const got = await seller.open(reply.frame);
  assert.deepEqual([got.oldCopy, got.unseen], [true, 5]);
  assert.deepEqual(got.again.slice(-3), sent.map((f) => f.hash));
  for (const f of sent) await take(buyer, (await seller.sealAgain(f.frame)).frame);
  for (const f of frames.slice(0, 2)) await assert.rejects(buyer.open((await seller.sealAgain(f)).frame), refused('HIRE_FRAME_DONE'));
  const next = await seller.open((await buyer.seal('chat', 'now I have them')).frame);
  assert.deepEqual([next.oldCopy, next.again, next.unseen], [false, [], 0]);
  assert.deepEqual(await counts(seller), { missing: 0, notSeen: 0 });
});

test('one message can\'t arrive twice, although it was sealed twice: whichever comes first, done or not', async () => {
  for (const firstIsNew of [false, true]) for (const isDone of [false, true]) {
    const { buyer, seller } = pair();
    await take(seller, (await buyer.seal('chat', 'hello')).frame);
    const x = await buyer.seal('chat', 'run it once');
    // Junction41 says that the number is taken, and passes on both.
    const y = await buyer.sealAgain(x.frame);
    const [first, second] = firstIsNew ? [y, x] : [x, y];
    const got = await seller.open(first.frame);
    if (isDone) await seller.done(got.hash);
    await assert.rejects(seller.open(second.frame), refused('HIRE_FRAME_DONE', undefined, ['run it once']));
    await assert.rejects(seller.open(second.frame), refused('HIRE_FRAME_DONE'));
    // It counts as come, so nothing seems to be missing, and the same words in a message of their own are another message.
    const next = await seller.open((await buyer.seal('chat', 'run it once')).frame);
    assert.deepEqual([next.missing, next.broken, (await seller.status()).missing], [0, false, 0]);
    // On the other side too: one that was sealed again isn't waited for under its old number.
    await buyer.open((await seller.seal('chat', 'ran it')).frame);
    assert.equal((await buyer.status()).notSeen, 0);
  }
});

test('a message sealed again has a time that isn\'t before the first one\'s', async () => {
  let t = 1766470000;
  const buyer = side('buyer', new Folder(), { now: () => t });
  const x = await buyer.seal('chat', 'x');
  t -= 5000;
  assert.equal(header((await buyer.sealAgain(x.frame)).frame).ts, 1766470000);
});

test('an answer that was held back says how much its writer hadn\'t seen', async () => {
  const { buyer, seller } = pair();
  await take(seller, (await buyer.seal('chat', 'Shall I translate it?')).frame);
  const yes = await seller.seal('chat', 'Yes, go ahead');
  // It is held back until the buyer has asked something else.
  await buyer.seal('chat', 'And delete the original?');
  assert.equal((await take(buyer, yes.frame)).unseen, 1);
  const { frame } = await buyer.seal('chat', 'Third');
  const late = await take(seller, frame);
  assert.deepEqual([late.missing, late.unseen], [1, 0]);
  assert.equal((await take(buyer, (await seller.seal('chat', 'I have the third')).frame)).unseen, 2, 'the second is missing, so all from there on count');
});

test('the notes don\'t grow without end: 1,000 handled messages are kept, and older ones are refused by their time', async () => {
  const folder = new Folder();
  const buyer = side('buyer');
  const seller = side('seller', folder);
  // One that is held back, and its second sealing, which is handled.
  await take(seller, (await buyer.seal('chat', 'first')).frame);
  const x = await buyer.seal('chat', 'run it once');
  const y = await buyer.sealAgain(x.frame);
  await take(seller, y.frame);
  // Then 1,000 others. The notes are written by hand here, as `done` writes them.
  const notes = JSON.parse(folder.saved!);
  assert.equal(notes.done.length, 2);
  const others = Array.from({ length: 998 }, (_, i) => createHash('sha256').update(String(i)).digest('hex') + String(header(y.frame).ts + 1 + i));
  notes.done = [...notes.done, ...others];
  folder.saved = JSON.stringify(notes);
  const z = await buyer.seal('chat', 'z');
  await take(seller, z.frame);
  assert.equal(JSON.parse(folder.saved!).done.length, 1000);
  await assert.rejects(seller.open(y.frame), refused('HIRE_FRAME_DONE'), 'still known');
  await take(seller, (await buyer.seal('chat', 'the last one that fits')).frame);
  // Now nothing is known of either sealing any more.
  await assert.rejects(seller.open(y.frame), refused('HIRE_FRAME_DONE'), 'its number was used, so it was handled long ago');
  await assert.rejects(seller.open(x.frame), refused('HIRE_FRAME_TOO_LATE', undefined, ['run it once']));
  assert.equal((await take(seller, (await buyer.seal('chat', 'goes on')).frame)).missing, 0);
  // A clock that is behind isn't taken for a late message, as long as they come in their order.
  const slow = side('buyer', new Folder(), { now: () => 5 });
  await assert.rejects(seller.open((await slow.seal('chat', 'a')).frame), refused('HIRE_FRAME_TOO_LATE'));
});

test('the clock of the other side may be wrong: by an hour nothing is run twice, by a year nothing is stopped', async () => {
  for (const [ahead, code] of [[3600, 'HIRE_FRAME_TOO_LATE'], [365 * 86400, null]] as const) {
    const folder = new Folder();
    let t = 1766470000 + ahead;
    const buyer = side('buyer', new Folder(), { now: () => t++ });
    const seller = side('seller', folder);
    const x = await buyer.seal('chat', 'run it once');
    await take(seller, (await buyer.sealAgain(x.frame)).frame);
    const notes = JSON.parse(folder.saved!);
    // As it is once 1,000 others were handled.
    Object.assign(notes, { tooOld: Number(notes.done[0].slice(64)), done: [] });
    folder.saved = JSON.stringify(notes);
    if (code) await assert.rejects(seller.open(x.frame), refused(code));
    else assert.ok(notes.tooOld < 1766470000 + 2 * 86400);
  }
});

test('a clock that is behind stops nothing, as long as the messages come in their order', async () => {
  const folder = new Folder();
  const buyer = side('buyer', new Folder(), { now: () => 5 });
  const seller = side('seller', folder);
  await take(seller, (await buyer.seal('chat', 'one')).frame);
  folder.saved = JSON.stringify({ ...JSON.parse(folder.saved!), tooOld: 1766470000 });
  assert.equal((await take(seller, (await buyer.seal('chat', 'two')).frame)).text, 'two');
});

test('a number that is higher than the last one: only what the other side hasn\'t reported has to be sealed again', async () => {
  const { buyer, seller } = pair();
  await take(buyer, (await seller.seal('chat', 'one')).frame);
  await take(seller, (await buyer.seal('chat', 'got it')).frame);
  const two = await seller.seal('chat', 'two');
  const got = await seller.open(byHand('buyer', { lastSeen: [`${header(two.frame).device}:9`] }, 'x').frame);
  assert.deepEqual([got.oldCopy, got.again, got.unseen, (await seller.status()).notSeen], [true, [two.hash], 1, 1]);
});

test('a number that two messages had, and that was reported before the second one came: that one is named too', async () => {
  const { buyer, seller, frames } = await restored();
  const sent = [await seller.seal('chat', 'new 2'), await seller.seal('chat', 'new 3'), await seller.seal('chat', 'new 4')];
  // It says "I have up to number 4", and means the ones from before the copy.
  const first = await seller.open((await buyer.seal('chat', 'hi')).frame);
  assert.deepEqual([first.oldCopy, first.again], [false, []]);
  await assert.rejects(buyer.open(sent[0].frame), refused('HIRE_FRAME_AGAIN'));
  const then = await seller.open((await buyer.seal('chat', 'hi again')).frame);
  assert.deepEqual([then.oldCopy, then.again, then.unseen], [true, [...frames.slice(0, 2).map(hireFrameHash), ...sent.map((f) => f.hash)], 5]);
  for (const f of sent) assert.match((await take(buyer, (await seller.sealAgain(f.frame)).frame)).text, /^new/);
  assert.equal((await seller.status()).notSeen, 5, 'two to seal again, and three that aren\'t reported yet');
});

test('after a long history a new device isn\'t held against the other side: 100 messages go again, and nothing is unseen for ever', async () => {
  const folder = new Folder();
  const buyer = side('buyer');
  const seller = side('seller', folder);
  let last = '';
  for (let i = 0; i < 105; i++) {
    last = (await seller.seal('chat', String(i))).frame;
    await seller.sent(last);
    await take(buyer, last);
  }
  await take(seller, (await buyer.seal('chat', 'all seen')).frame);
  assert.equal(JSON.parse(folder.saved!).mine[0].waiting.length, 100);
  const sign = { lastSeen: [`${header(last).device}:2147483647`] };
  const got = await seller.open(byHand('buyer', sign, 'x').frame);
  assert.deepEqual([got.oldCopy, got.again.length, got.unseen], [true, 100, 100]);
  const notes = JSON.parse(folder.saved!);
  folder.saved = JSON.stringify({ ...notes, again: [] });
  assert.equal((await seller.open(byHand('buyer', { ...sign, seq: 1, prev: got.hash }, 'y').frame)).unseen, 0);
  assert.equal((await seller.status()).notSeen, 0);
});

test('the other side can\'t make this one seal all of its messages again and again', async () => {
  const { buyer, seller } = pair();
  let sealed = 0;
  const say = async (frame: Promise<{ frame: string }>) => { const { frame: f } = await frame; sealed++; await seller.sent(f); return f; };
  let mine = await Promise.all(['one', 'two', 'three'].map((text) => say(seller.seal('chat', text))));
  const lies = [];
  for (let seq = 0, prev = REF; seq < 8; seq++) {
    const lie = byHand('buyer', { seq, prev, lastSeen: [`${header(mine.at(-1)!).device}:2147483647`] }, `lie ${seq}`).frame;
    const got = await take(seller, lie);
    prev = got.hash;
    lies.push([got.oldCopy, got.oldCopyDoubted, got.again.length]);
    const again = [];
    for (const f of mine) if (got.again.includes(hireFrameHash(f))) again.push(await say(seller.sealAgain(f)));
    if (again.length > 0) mine = again;
  }
  assert.deepEqual(lies, [...Array(3).fill([true, false, 3]), ...Array(5).fill([false, true, 0])]);
  assert.equal(sealed, 12);
  for (const f of mine) assert.equal((await take(buyer, f)).kind, 'chat');
  assert.equal((await take(seller, (await buyer.seal('chat', 'all three are here')).frame)).unseen, 0);
});

test('with more devices than one message can report, those that aren\'t named keep what was known of them', async () => {
  const { buyer, seller } = pair();
  const mine = await seller.seal('chat', 'mine');
  await take(buyer, mine.frame);
  await take(seller, (await buyer.seal('chat', 'seen')).frame);
  assert.equal((await seller.status()).notSeen, 0);
  const others = Array.from({ length: 32 }, (_, i) => `other${String(i).padStart(7, '0')}:0`);
  assert.equal((await seller.open(byHand('buyer', { lastSeen: others }, 'full').frame)).unseen, 0);
  assert.equal((await seller.open(byHand('buyer', { device: 'handmade0001', lastSeen: others.slice(1) }, 'not full').frame)).unseen, 1);
});

test('no more than 1,000 messages wait, on either side, and none of them is lost', async () => {
  const folder = new Folder();
  const buyer = side('buyer');
  const seller = side('seller', folder);
  const one = await seller.open((await buyer.seal('chat', 'one')).frame);
  const notes = JSON.parse(folder.saved!);
  notes.opened = Array.from({ length: 1000 }, (_, i) => ({ ...notes.opened[0], ...(i ? { hash: createHash('sha256').update(String(i)).digest('hex') } : {}) }));
  notes.unsent = Array.from({ length: 1000 }, () => 'x');
  folder.saved = JSON.stringify(notes);
  const two = await buyer.seal('chat', 'two');
  await assert.rejects(seller.open(two.frame), refused('HIRE_FRAMES_WAITING', undefined, ['two']));
  await assert.rejects(seller.seal('chat', 'three'), refused('HIRE_FRAMES_WAITING', undefined, ['three']));
  assert.equal(folder.saved, JSON.stringify(notes));
  await seller.done(one.hash);
  assert.equal((await seller.open(two.frame)).text, 'two');
  await seller.sent('x');
  await seller.seal('chat', 'three');
});

test('a side that leaves gaps or takes a new device without end is refused at some point', async () => {
  const folder = new Folder();
  const seller = side('seller', folder);
  const known = side('buyer');
  await take(seller, (await known.seal('chat', 'one')).frame);
  const notes = JSON.parse(folder.saved!);
  notes.others = [...Array.from({ length: 999 }, (_, i) => ({ ...notes.others[0], device: `old${String(i).padStart(9, '0')}` })), notes.others[0]];
  folder.saved = JSON.stringify(notes);
  await assert.rejects(seller.open((await side('buyer').seal('chat', 'x')).frame), refused('HIRE_FRAME_GAPS'));
  await take(seller, (await known.seal('chat', 'two')).frame);
  await known.seal('chat', 'held back');
  await assert.rejects(seller.open((await known.seal('chat', 'four')).frame), refused('HIRE_FRAME_GAPS'));
});

test('an other side that keeps saying "old copy" doesn\'t fill the notes either', async () => {
  const folder = new Folder();
  const seller = side('seller', folder);
  for (let i = 0; i < 40; i++) {
    const { frame } = await seller.seal('chat', 'x');
    await seller.sent(frame);
    await seller.open(byHand('buyer', { device: `liar${String(i).padStart(8, '0')}`, lastSeen: [`${header(frame).device}:2147483647`] }, `x${i}`).frame);
  }
  assert.equal(JSON.parse(folder.saved!).mine.length, 4);
  assert.equal((await seller.status()).again.length, 3, 'three names were changed, with one message each');
});

test('a history that was written twice is said, and what comes after it still opens', async () => {
  const { buyer, seller } = await restored();
  let last = '';
  for (let i = 0; i < 4; i++) last = (await seller.seal('chat', `new ${i}`)).frame;
  assert.equal(header(last).seq, 5);
  const got = await buyer.open(last);
  assert.deepEqual([got.text, got.missing, got.broken], ['new 3', 0, true]);
  // Late ones that aren't what the later one was built on.
  const mine = side('buyer');
  const a = await restored();
  const forked = (await a.seller.seal('chat', 'other 2')).frame;
  await mine.open(a.frames[0]);
  await mine.open(a.frames[3]);
  assert.equal((await mine.open(forked)).broken, true);
  assert.equal((await mine.open(a.frames[1])).broken, false);
});

test('one key opens one message, also when a number was used twice', async () => {
  const { buyer, seller, frames } = await restored();
  const same = (await seller.seal('chat', 'same number, other text')).frame;
  assert.deepEqual([header(same).seq, header(same).device], [header(frames[2]).seq, header(frames[2]).device]);
  const all = [...frames, same, (await buyer.seal('chat', 'the other way')).frame];
  const keyOf = (f: string) => side(header(f).sender === 'seller' ? 'buyer' : 'seller').frameKey(f);
  for (const f of all) for (const g of all) {
    const from = header(g).sender;
    if (f === g) assert.equal(openFrameWithKey(g, keyOf(f), pub(from)).text, buyer.read(g).text);
    else assert.throws(() => openFrameWithKey(g, keyOf(f), pub(from)), refused('HIRE_FRAME_NOT_OPENED'));
  }
  assert.equal(new Set(all.map((f) => hex(keyOf(f)))).size, all.length);
  for (const known of [KEYS.b2s, KEYS.s2b, KEYS.job]) assert.ok(!all.some((f) => hex(keyOf(f)) === hex(known)));
});

test('SovGuard checks the signature and the commit as well', async () => {
  const { seller, buyer } = pair();
  const { frame } = await seller.seal('chat', 'hello');
  assert.throws(() => openFrameWithKey(frame, buyer.frameKey(frame), pub('buyer')), refused('HIRE_FRAME_SIGNATURE'));
  const bad = byHand('seller', {}, 'hello', { commit: h64('0') }).frame;
  assert.throws(() => openFrameWithKey(bad, buyer.frameKey(bad), pub('seller')), refused('HIRE_FRAME_COMMIT', undefined, ['hello']));
});

const OTHERS: Array<[string, Partial<HireFrameHeader>]> = [
  ['jobRef', { jobRef: h64('cd') }], ['sender', { sender: 'seller' }], ['device', { device: 'other0000000' }], ['seq', { seq: 1 }], ['lastSeen', { lastSeen: ['other0000000:7'] }], ['prev', { prev: h64('ee') }],
  ['commit', { commit: h64('ee') }], ['kind', { kind: 'end_reason' }], ['ts', { ts: 1 }],
];
for (const [name, part] of OTHERS) {
  test(`changed on the way: ${name}`, async () => {
    const { buyer, seller } = pair();
    const f = parseHireFrame((await buyer.seal('chat', 'secret')).frame);
    // The first message of a device can only have the hire itself before it.
    const code = { jobRef: 'HIRE_FRAME_OTHER_HIRE', sender: 'HIRE_FRAME_OWN', prev: 'HIRE_FRAME_FORM' }[name] ?? 'HIRE_FRAME_SIGNATURE';
    const header = { ...f.header, ...part, ...(name === 'jobRef' ? { prev: h64('cd') } : {}) };
    await assert.rejects(seller.open(encodeHireFrame({ ...f, header })), refused(code, undefined, ['secret']));
    assert.deepEqual(await counts(seller), { missing: 0, notSeen: 0 });
    assert.equal((await seller.open(encodeHireFrame(f))).text, 'secret', 'the real one still opens');
  });
}

test('changed bytes, another signer, and the direction', async () => {
  const { buyer, seller } = pair();
  const f = parseHireFrame((await buyer.seal('chat', 'secret')).frame);
  const flip = (b: Uint8Array) => Uint8Array.from(b, (x, i) => (i === 5 ? x ^ 1 : x));
  for (const part of [{ nonce: flip(f.nonce) }, { ct: flip(f.ct) }, { sig: flip(f.sig) }]) await assert.rejects(seller.open(encodeHireFrame({ ...f, ...part })), refused('HIRE_FRAME_SIGNATURE'));
  // Somebody without the hire's keys, who signs with a key of their own.
  const own = ed25519.sign(frameDigest(f.header, f.nonce, f.ct), fixedRandom('stranger')(32));
  await assert.rejects(seller.open(encodeHireFrame({ ...f, sig: own })), refused('HIRE_FRAME_SIGNATURE'));
  // The right signer, but sealed with something else.
  const ct = flip(f.ct);
  await assert.rejects(seller.open(encodeHireFrame({ ...f, ct, sig: ed25519.sign(frameDigest(f.header, f.nonce, ct), SIGN.buyer) })), refused('HIRE_FRAME_NOT_OPENED'));
  await assert.rejects(buyer.open(encodeHireFrame(f)), refused('HIRE_FRAME_OWN'));
});

test('two messages in one: the commit has to be that of the text', async () => {
  const { seller } = pair();
  await assert.rejects(seller.open(byHand('buyer', {}, 'secret', { commit: h64('0') }).frame), refused('HIRE_FRAME_COMMIT', undefined, ['secret']));
  assert.equal((await seller.open(byHand('buyer', {}, 'fine').frame)).text, 'fine');
});

test('a sealed content that isn\'t text, or not what its kind has to be', async () => {
  const { buyer, seller } = pair();
  await assert.rejects(seller.open(byHand('buyer', {}, Uint8Array.of(0xff, 0xfe)).frame), refused('HIRE_FRAME_FORM'));
  await assert.rejects(seller.open(byHand('buyer', { seq: 0, prev: h64('1') }, 'x').frame), refused('HIRE_FRAME_FORM'));
  await assert.rejects(seller.open(byHand('buyer', { kind: 'review_note' }, 'x'.repeat(501)).frame), refused('HIRE_FRAME_FORM'));
  for (const wrong of ['hello', '{"text":"x"}', '{"text":"x","manifest":null}', '{"manifest":null,"text":"x","more":1}', '{"manifest":"x","text":"x"}', '{"manifest":null,"text":"a","text":"x"}', '{"manifest":null,"text":7}']) {
    await assert.rejects(buyer.open(byHand('seller', { kind: 'delivery' }, wrong).frame), refused('HIRE_FRAME_FORM'), wrong);
  }
  await assert.rejects(seller.open(byHand('buyer', { kind: 'file' }, 'hello').frame), refused('HIRE_FILES_FORM'));
});

test('kinds that only one side sends', async () => {
  const { buyer, seller } = pair();
  await assert.rejects(buyer.seal('delivery', 'x'), refused('HIRE_FRAME_KIND'));
  await assert.rejects(seller.seal('review_note', 'x'), refused('HIRE_FRAME_KIND'));
  await assert.rejects(seller.open(byHand('buyer', { kind: 'delivery' }, '{"manifest":null,"text":"x"}').frame), refused('HIRE_FRAME_KIND'));
  await assert.rejects(buyer.open(byHand('seller', { kind: 'review_note' }, 'x').frame), refused('HIRE_FRAME_KIND'));
  await assert.rejects(buyer.seal('file' as HireKind, '{}'), refused('HIRE_FRAME_KIND'));
  await assert.rejects(buyer.seal('note' as any, 'x'), refused('HIRE_FRAME_KIND'));
  await assert.rejects(buyer.seal('chat', 7 as any), refused('HIRE_VALUE', 'text'));
});

test('how long a message may be', async () => {
  const { buyer, seller } = pair();
  const most = 'x'.repeat(16350);
  const { frame } = await buyer.seal('chat', most);
  assert.ok(frame.length < 32768);
  assert.equal((await seller.open(frame)).text, most);
  await assert.rejects(buyer.seal('chat', `${most}x`), refused('HIRE_MESSAGE_TOO_LONG'));
  await assert.rejects(buyer.seal('review_note', 'x'.repeat(501)), refused('HIRE_MESSAGE_TOO_LONG'));
  await buyer.seal('review_note', 'x'.repeat(500));
  assert.equal(header((await buyer.seal('chat', 'next')).frame).seq, 2, 'a refused one takes no number');
});

test('a delivery names the list of its files', async () => {
  const { buyer, seller } = pair();
  const { frame } = await seller.seal('delivery', 'Here you are', { manifest: h64('77') });
  const got = await buyer.open(frame);
  assert.deepEqual([got.text, got.about], ['Here you are', { manifest: h64('77') }]);
  assert.equal((await buyer.open((await seller.seal('delivery', 'No files')).frame)).about?.manifest, null);
  await assert.rejects(seller.seal('delivery', 'x', { manifest: 'x' }), refused('HIRE_VALUE', 'manifest'));
  await assert.rejects(seller.seal('chat', 'x', { manifest: h64('77') }), refused('HIRE_VALUE', 'manifest'));
});

test('a form of a message other than the one it is written in is refused before anything is opened', async () => {
  const { buyer, seller } = pair();
  const { frame } = await buyer.seal('chat', 'x');
  const o = JSON.parse(frame);
  const forms: Array<[unknown, string]> = [
    [null, 'HIRE_FRAME_FORM'], [7, 'HIRE_FRAME_FORM'], ['', 'HIRE_FRAME_FORM'], ['[]', 'HIRE_FRAME_FORM'], ['null', 'HIRE_FRAME_FORM'], [` ${frame}`, 'HIRE_FRAME_FORM'], [`${frame}${' '.repeat(33000)}`, 'HIRE_FRAME_FORM'],
    [JSON.stringify({ ...o, x: 1 }), 'HIRE_FRAME_FORM'], [JSON.stringify({ ...o, h: { ...o.h, note: 'x' } }), 'HIRE_FRAME_FORM'], [frame.replace('"kind":"chat"', '"kind":"chat","kind":"chat"'), 'HIRE_FRAME_FORM'],
    [JSON.stringify({ ...o, h: { ...o.h, v: 3 } }), 'HIRE_FRAME_VERSION'], [JSON.stringify({ ...o, h: { ...o.h, suite: 'j41-seal-v3' } }), 'HIRE_FRAME_VERSION'],
    ...[{ sender: 'judge' }, { device: 'short' }, { device: 'with space 0' }, { seq: -1 }, { seq: 1.5 }, { seq: 2147483648 }, { seq: '0' }, { lastSeen: 'x' }, { lastSeen: ['x'] }, { lastSeen: ['other0000000:-1'] },
      { lastSeen: ['other0000000:01'] }, { lastSeen: ['other0000000:1', 'other0000000:2'] }, { lastSeen: Array.from({ length: 33 }, (_, i) => `other00000${10 + i}:1`) }, { prev: '-' }, { commit: 'x' }, { kind: 'note' }, { ts: 'now' }, { ts: -1 }]
      .map((part): [string, string] => [JSON.stringify({ ...o, h: { ...o.h, ...part } }), 'HIRE_FRAME_FORM']),
    [JSON.stringify({ ...o, c: o.c.slice(4) }), 'HIRE_FRAME_FORM'], [JSON.stringify({ ...o, n: `${o.n}==` }), 'HIRE_FRAME_FORM'], [JSON.stringify({ ...o, s: o.s.slice(4) }), 'HIRE_FRAME_FORM'],
    // A message of a contract: the same suite, another header.
    [encodeFrame(sealFrame({ key: deriveDirectionKeys(KEYS.job).b2s, signSecret: SIGN.buyer, header: { channel: REF, dir: 'b2s', seq: 0, requestId: 'x' }, plaintext: utf8Bytes('x') })), 'HIRE_FRAME_FORM'],
  ];
  for (const [form, code] of forms) await assert.rejects(seller.open(form as any), refused(code), String(form).slice(0, 400));
});

test('at most 32 devices are named in a message, the ones heard last', async () => {
  const { buyer, seller } = pair();
  const devices = [];
  for (let i = 0; i < 34; i++) {
    const f = (await side('seller').seal('chat', String(i))).frame;
    devices.push(header(f).device);
    await buyer.open(f);
  }
  const { lastSeen } = header((await buyer.seal('chat', 'x')).frame);
  assert.deepEqual(lastSeen, devices.slice(2).map((d) => `${d}:0`));
  void seller;
});

test('either side can show single lines, and anybody can check who wrote them and what', async () => {
  const { buyer, seller } = pair();
  for (const kind of HIRE_KINDS.filter((k) => k !== 'file' && k !== 'review_note')) {
    const [from, to, sender] = kind === 'delivery' ? [seller, buyer, 'seller'] : [buyer, seller, 'buyer'];
    const { frame, hash } = await from.seal(kind, `about ${kind}`, ABOUT[kind]);
    for (const who of [from, to]) {
      const shown = who.show(frame);
      const got = verifyShown(shown, HIRE);
      assert.deepEqual([got.sender, got.kind, got.text, got.hash], [sender, kind, `about ${kind}`, hash]);
      assert.deepEqual(Object.keys(shown).sort(), ['content', 'frame', 'kf']);
    }
  }
});

test('a shown line that isn\'t what was sent is refused', async () => {
  const { buyer, seller } = pair();
  const { frame } = await buyer.seal('chat', 'I pay 5');
  const shown = seller.show(frame);
  const kf = Buffer.from(shown.kf, 'base64url');
  const wrong = [
    { ...shown, content: 'I pay 50' }, { ...shown, kf: changed(shown.kf) }, { ...shown, kf: Buffer.concat([kf, Buffer.alloc(1)]).toString('base64url') }, { ...shown, kf: '' }, { ...shown, content: undefined as any },
    { ...shown, frame: (await buyer.seal('chat', 'I pay 5')).frame },
  ];
  for (const w of wrong) assert.throws(() => verifyShown(w, HIRE), refused('HIRE_SHOWN_WRONG', undefined, ['I pay']));
  // Written by somebody else, or in another hire.
  const f = parseHireFrame(frame);
  assert.throws(() => verifyShown({ ...shown, frame: encodeHireFrame({ ...f, header: { ...f.header, sender: 'seller' } }) }, HIRE), refused('HIRE_FRAME_SIGNATURE'));
  assert.throws(() => verifyShown(shown, { ...HIRE, buyerSigKey: HIRE.sellerSigKey }), refused('HIRE_FRAME_SIGNATURE'));
  assert.throws(() => verifyShown(shown, { ...HIRE, ref: h64('cd') }), refused('HIRE_FRAME_OTHER_HIRE'));
  assert.throws(() => verifyShown(null as any, HIRE), refused('HIRE_FRAME_FORM'));
});

test('what one line is shown with opens no other, and never the line itself', async () => {
  const { buyer, seller } = pair();
  const [one, two] = [(await buyer.seal('chat', 'one')).frame, (await buyer.seal('chat', 'two')).frame];
  const kf = Uint8Array.from(Buffer.from(seller.show(one).kf, 'base64url'));
  for (const f of [one, two]) assert.throws(() => openFrameWithKey(f, kf, pub('buyer')), refused('HIRE_FRAME_NOT_OPENED'));
});

test('a private note and a list of files are never shown', async () => {
  const { buyer, seller } = pair();
  const note = (await buyer.seal('review_note', 'between us')).frame;
  for (const who of [buyer, seller]) assert.throws(() => who.show(note), refused('HIRE_FRAME_KIND'));
  for (const kind of ['review_note', 'file'] as const) {
    const { frame, k } = byHand('buyer', { kind }, 'between us');
    assert.throws(() => verifyShown({ frame, kf: Buffer.from(k).toString('base64url'), content: 'between us' }, HIRE), refused('HIRE_FRAME_KIND', undefined, ['between us']));
  }
});

test('notes that can\'t be read are said, never begun anew', async () => {
  const folder = new Folder();
  const buyer = side('buyer', folder);
  await buyer.open((await side('seller').seal('chat', 'x')).frame);
  await buyer.seal('chat', 'y');
  const good = JSON.parse(folder.saved!);
  const wrong = [
    {}, [], 7, { ...good, v: 2 }, { ...good, ref: h64('cd') }, { ...good, role: 'seller' }, { ...good, mine: null }, { ...good, mine: [{ ...good.mine[0], last: 'x' }] }, { ...good, mine: [{ ...good.mine[0], device: '' }] },
    { ...good, others: [{ ...good.others[0], gaps: [{}] }] }, { ...good, opened: [{ ...good.opened[0], commit: 'x' }] }, { ...good, opened: undefined }, { ...good, done: ['x'] }, { ...good, again: ['x'] }, { ...good, tooOld: 'x' },
    { ...good, mine: [{ ...good.mine[0], waiting: [{ seq: 0 }] }] }, { ...good, mine: [{ ...good.mine[0], settled: ['x'] }] }, { ...good, others: [{ ...good.others[0], clash: 1 }] }, { ...good, others: [{ ...good.others[0], hash: 'x' }] }, { ...good, unsent: [7] },
  ];
  for (const w of wrong) {
    folder.saved = JSON.stringify(w);
    await assert.rejects(buyer.seal('chat', 'z'), refused('HIRE_FRAME_NOTES'), JSON.stringify(w).slice(0, 80));
    assert.equal(folder.saved, JSON.stringify(w), 'and left as they are');
  }
  folder.saved = JSON.stringify(good);
  await buyer.seal('chat', 'z');
});

test('what a program is built with is checked', () => {
  for (const [part, field] of [[{ role: 'judge' }, 'role'], [{ signSecret: new Uint8Array(31) }, 'signSecret'], [{ otherSigKey: 'x' }, 'otherSigKey'], [{ otherSigKey: pub('buyer') }, 'otherSigKey'], [{ store: null }, 'store'], [{ now: undefined }, 'now']] as const) {
    assert.throws(() => side('buyer', undefined, part), refused('HIRE_VALUE', field), field);
  }
});

test('a program that is written to a log shows no key', async () => {
  const buyer = side('buyer');
  await buyer.seal('chat', 'x');
  const seen = inspect(buyer, { depth: 9, showHidden: true }) + JSON.stringify(buyer);
  assert.doesNotMatch(seen, /Uint8Array|b2s|signSecret/);
});

test('the line of a delivery: that very message, of this hire, from the seller', async () => {
  const { buyer, seller } = pair();
  const { frame, hash } = await seller.seal('delivery', 'Here you are');
  const line = (part: object = {}) => buildDeliver({ ref: REF, delivery: hash, ts: 1766469900, ...part });
  assert.deepEqual(checkDeliverParts({ text: line(), frame }, HIRE), { ref: REF, delivery: hash, ts: 1766469900 });

  const other = (await seller.seal('delivery', 'Here you are')).frame;
  assert.throws(() => checkDeliverParts({ text: line(), frame: other }, HIRE), refused('HIRE_DELIVERY_CHANGED'));
  assert.throws(() => checkDeliverParts({ text: line(), frame: undefined as any }, HIRE), refused('HIRE_DELIVERY_CHANGED'));
  assert.throws(() => checkDeliverParts({ text: line({ ref: h64('cd') }), frame }, HIRE), refused('HIRE_LINE_OTHER_HIRE'));
  // The hash fits, but it is a chat message, one of the buyer, one of another hire, or signed by somebody else.
  const chat = await seller.seal('chat', 'done');
  assert.throws(() => checkDeliverParts({ text: line({ delivery: chat.hash }), frame: chat.frame }, HIRE), refused('HIRE_DELIVERY_CHANGED'));
  const ofBuyer = byHand('buyer', { kind: 'delivery' }, '{"manifest":null,"text":"x"}').frame;
  assert.throws(() => checkDeliverParts({ text: line({ delivery: hireFrameHash(ofBuyer) }), frame: ofBuyer }, HIRE), refused('HIRE_DELIVERY_CHANGED'));
  const elsewhere = byHand('seller', { kind: 'delivery', jobRef: h64('cd'), prev: h64('cd') }, '{"manifest":null,"text":"x"}').frame;
  assert.throws(() => checkDeliverParts({ text: line({ delivery: hireFrameHash(elsewhere) }), frame: elsewhere }, HIRE), refused('HIRE_FRAME_OTHER_HIRE'));
  assert.throws(() => checkDeliverParts({ text: line(), frame }, { ...HIRE, sellerSigKey: HIRE.buyerSigKey }), refused('HIRE_FRAME_SIGNATURE'));
  void buyer;
});

test('the line of a dispute: that very reason, from whoever signed it, or none', async () => {
  const { buyer, seller } = pair();
  for (const [by, from, not] of [['buyer', buyer, 'seller'], ['seller', seller, 'buyer']] as const) {
    const { frame, commit } = await from.seal('dispute_reason', 'A page is missing');
    const text = buildDispute({ ref: REF, reason: commit, ts: 1766470000 });
    assert.deepEqual(checkDisputeParts({ text, frame, by }, HIRE), { ref: REF, reason: commit, ts: 1766470000 });
    assert.throws(() => checkDisputeParts({ text, frame, by: not }, HIRE), refused('HIRE_REASON_CHANGED'));
    assert.throws(() => checkDisputeParts({ text, frame: null, by }, HIRE), refused('HIRE_REASON_CHANGED'));
    const none = buildDispute({ ref: REF, reason: null, ts: 1766470000 });
    assert.equal(checkDisputeParts({ text: none, frame: null, by }, HIRE).reason, null);
    assert.throws(() => checkDisputeParts({ text: none, frame, by }, HIRE), refused('HIRE_REASON_CHANGED'));
    assert.throws(() => checkDisputeParts({ text: buildDispute({ ref: h64('cd'), reason: commit, ts: 1 }), frame, by }, HIRE), refused('HIRE_LINE_OTHER_HIRE'));
    const again = (await from.seal('dispute_reason', 'A page is missing')).frame;
    assert.throws(() => checkDisputeParts({ text, frame: again, by }, HIRE), refused('HIRE_REASON_CHANGED'));
    const chat = await from.seal('chat', 'A page is missing');
    assert.throws(() => checkDisputeParts({ text: buildDispute({ ref: REF, reason: chat.commit, ts: 1 }), frame: chat.frame, by }, HIRE), refused('HIRE_REASON_CHANGED'));
    const f = parseHireFrame(frame);
    const changedFrame = encodeHireFrame({ ...f, sig: Uint8Array.from(f.sig, (x, i) => (i === 5 ? x ^ 1 : x)) });
    assert.throws(() => checkDisputeParts({ text, frame: changedFrame, by }, HIRE), refused('HIRE_FRAME_SIGNATURE'));
  }
});

test('the reason of a request carries what was asked for, so that it can\'t be shown beside another request', async () => {
  const { buyer, seller } = pair();
  const cases: Array<[HireKind, object, object, string]> = [
    ['extension_reason', { amount: 1.5, currency: 'VRSCTEST', tokens: 20000 }, { amount: '1.5', currency: 'VRSCTEST', tokens: 20000 }, '{"amount":"1.5","currency":"VRSCTEST","text":"More","tokens":20000}'],
    ['extension_reason', { currency: 'VRSCTEST', amount: '0.10' }, { amount: '0.1', currency: 'VRSCTEST', tokens: null }, '{"amount":"0.1","currency":"VRSCTEST","text":"More","tokens":null}'],
    ['budget_reason', { amount: 2, currency: 'VRSCTEST', breakdown: '2 x "1"' }, { amount: '2', breakdown: '2 x "1"', currency: 'VRSCTEST' }, '{"amount":"2","breakdown":"2 x \\"1\\"","currency":"VRSCTEST","text":"More"}'],
    ['budget_reason', { amount: 0, currency: 'VRSCTEST' }, { amount: '0', breakdown: null, currency: 'VRSCTEST' }, '{"amount":"0","breakdown":null,"currency":"VRSCTEST","text":"More"}'],
    ['rejection_reason', { delivery: h64('78') }, { delivery: h64('78') }, `{"delivery":"${h64('78')}","text":"More"}`],
  ];
  for (const [kind, given, about, content] of cases) {
    const { frame } = await seller.seal(kind, 'More', given);
    const got = await buyer.open(frame);
    assert.deepEqual([got.kind, got.text, got.about], [kind, 'More', about]);
    assert.equal(buyer.show(frame).content, content);
    assert.deepEqual(verifyShown(buyer.show(frame), HIRE).about, about);
  }
  const chat = await buyer.open((await seller.seal('end_reason', 'More')).frame);
  assert.equal(chat.about, null);
});

test('a reason without what it is about, or with something else, isn\'t sealed', async () => {
  const { seller } = pair();
  const wrong: Array<[HireKind, object | undefined, string]> = [
    ['extension_reason', undefined, 'amount'], ['extension_reason', { amount: 1 }, 'currency'], ['extension_reason', { amount: 1.123456789, currency: 'VRSCTEST' }, 'amount'], ['extension_reason', { amount: 1, currency: 'A B' }, 'currency'],
    ['extension_reason', { amount: 1, currency: 'VRSCTEST', tokens: 1.5 }, 'tokens'], ['extension_reason', { amount: 1, currency: 'VRSCTEST', tokens: -1 }, 'tokens'], ['extension_reason', { amount: 1, currency: 'VRSCTEST', breakdown: 'x' }, 'breakdown'],
    ['budget_reason', { amount: 1, currency: 'VRSCTEST', breakdown: 7 }, 'breakdown'], ['rejection_reason', {}, 'delivery'], ['rejection_reason', { delivery: 'the first' }, 'delivery'], ['chat', { amount: 1 }, 'amount'], ['chat', { note: 1 }, 'about'], ['chat', { toString: 1 }, 'about'],
  ];
  for (const [kind, about, field] of wrong) await assert.rejects(seller.seal(kind, 'x', about), refused('HIRE_VALUE', field), `${kind} ${JSON.stringify(about)}`);
  assert.deepEqual(await seller.unsent(), []);
});

test('a reason that the other side made in another way is refused', async () => {
  const { buyer } = pair();
  for (const wrong of ['More', '{"text":"x"}', '{"amount":"1.50","currency":"VRSCTEST","text":"x","tokens":null}', '{"amount":1.5,"currency":"VRSCTEST","text":"x","tokens":null}', '{"amount":"1.5","currency":"VRSCTEST","text":"x"}',
    '{"amount":"1.5","amount":"9","currency":"VRSCTEST","text":"x","tokens":null}', '{"text":"x","amount":"1.5","currency":"VRSCTEST","tokens":null}', '[]', 'null']) {
    await assert.rejects(buyer.open(byHand('seller', { kind: 'extension_reason' }, wrong).frame), refused('HIRE_FRAME_FORM'), wrong);
  }
  assert.equal((await buyer.open(byHand('seller', { kind: 'extension_reason' }, '{"amount":"1.5","currency":"VRSCTEST","text":"x","tokens":null}').frame)).about?.amount, '1.5');
});
