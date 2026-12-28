/** A whole sealed hire with its buyer in a browser: nothing but the wallet's key is kept there. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { keyNumberOf, type HireMessage, type SealedJob } from '../../src/browser-hire/hire';
import { stepWithoutKey } from '../../src/browser-hire/lost';
import { buildAccept, buildDeliver, deriveFromIvk, hireSecrets, parseDispute, parseHireFrame, parseKeysLost, sealAccept, type HireFile } from '../../src/sealed-hire/index';
import { readMoreV1, readMoreYesV1, readReworkYesV1, stepHash } from '../../src/signing/steps-v1';
import { fixedRandom, h64 } from '../sealed-hire/helper';
import { all, derive, open, ordered, refused, running, words } from './hires';
import { Market, memoryLock, refusal, STRANGER } from './market';
import { NOW, person } from './people';

test('the order opens again with nothing but the key, and with no other', async () => {
  const m = await ordered();
  const hire = await open(m);
  assert.deepEqual([hire.order, hire.ref, hire.keyNumber, hire.owner], ['Translate this page.', m.ref, 11, null]);
  await assert.rejects(open(m, { derive: deriveFromIvk(fixedRandom('another wallet')(32)) }), refused('HIRE_OTHER_KEY'));
  await assert.rejects(open(m, { ref: h64('ab') }), refused('HIRE_VIEW_DIFFERS', 'the order'));
  await open(m, { ref: m.ref });
  const shown = `${inspect(hire, { depth: 20, showHidden: true, maxStringLength: null })}${JSON.stringify(hire)}`.replace(/[^0-9a-f]/g, '');
  for (const [name, secret] of Object.entries(await hireSecrets(derive, hire.facts))) {
    for (const form of [Buffer.from(secret).toString('hex'), [...secret].join('')]) assert.ok(!shown.includes(form), `a log of the hire shows ${name}`);
  }

  for (const [part, field] of [[{ jobHash: h64('ab') }, 'the hire\'s number'], [{ amount: 3 }, 'Amt'], [{ buyerVerusId: STRANGER }, 'From'], [{ hire: null }, 'the order'], [{ deadline: new Date(NOW).toISOString() }, 'Deadline']] as Array<[Partial<SealedJob>, string]>) {
    await assert.rejects(open(m, { job: m.job(part) }), refused('HIRE_VIEW_DIFFERS', field), field);
  }
  const other = await ordered({ text: 'Another order' });
  const swapped = m.job();
  swapped.sealed!.order = other.job().sealed!.order;
  await assert.rejects(open(m, { job: swapped }), (e: any) => /_CHANGED$/.test(e.code));
  for (const part of ['wrap', 'buyerJobKey', 'buyerSigKey'] as const) {
    const mixed = m.job();
    mixed.sealed!.order![part] = other.job().sealed!.order![part];
    await assert.rejects(open(m, { job: mixed }), (e: any) => /_CHANGED$/.test(e.code), part);
  }
  const gone = m.job();
  gone.sealed!.order = null;
  assert.equal((await open(m, { job: gone })).order, null, 'the texts were removed');
});

test('nothing is paid before the seller\'s answer fits, and then only what the line says', async () => {
  const m = await ordered();
  const hire = await open(m);
  assert.equal(await hire.look(m.job(), m.keys), 'waiting');
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('ACCEPT_PENDING'));
  await assert.rejects(hire.toPay(m.job({ declined: { reason: 'busy' }, status: 'cancelled' }), m.keys), refused('SELLER_DECLINED'));
  await assert.rejects(hire.toPay(m.job({ status: 'cancelled' }), m.keys), refused('ACCEPT_NEVER'));
  await assert.rejects(hire.take([], m.keys), refused('ACCEPT_PENDING'));

  await m.taken();
  const signature = m.accept.signature;
  m.accept.signature = person('Eve').program(m.accept.text);
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('ACCEPT_UNSIGNED'));
  m.accept.signature = signature;
  await assert.rejects(hire.toPay(m.job(), []), refused('ACCEPT_UNCHECKED'));
  await assert.rejects(hire.toPay(m.job(), m.owner.keys), refused('ACCEPT_UNCHECKED'));
  await assert.rejects(hire.toPay(m.job(), { ...m.seller.keys, cachedAt: new Date((NOW - 601) * 1000).toISOString() }), refused('ACCEPT_UNCHECKED'));
  await assert.rejects(hire.toPay(m.job({ jobHash: h64('ab') }), m.keys), refused('HIRE_VIEW_DIFFERS', 'the hire\'s number'));

  assert.deepEqual(await hire.toPay(m.job(), m.keys), { payTo: m.seller.id, amount: '3.5', fee: '0.175', currency: 'VRSCTEST' });
  assert.equal(await hire.look(m.job(), m.keys), 'taken');
  const pay = (payment: any, part: any = {}) => hire.toPay(m.job({ payment: { ...m.job().payment, ...payment }, ...part }), m.keys);
  await assert.rejects(pay({ address: STRANGER }), refused('HIRE_VIEW_DIFFERS', 'PayTo'));
  await assert.rejects(pay({ address: null }), refused('HIRE_VIEW_DIFFERS', 'PayTo'));
  await assert.rejects(pay({ feeAmount: 0.3 }), refused('HIRE_VIEW_DIFFERS', 'Fee'));
  await assert.rejects(pay({}, { amount: 4 }), refused('HIRE_VIEW_DIFFERS', 'Amt'));
  await assert.rejects(pay({ verified: true }), refused('HIRE_PAID'));
  await assert.rejects(pay({}, { status: 'disputed' }), refused('HIRE_NOT_NOW'));

  // Another answer later, though the seller signed it too, and one that is gone.
  const second = await sealAccept({ line: hire.line, buyerJobKey: m.body!.buyerJobKey, kHire: new Uint8Array(32).fill(7), ts: NOW + 9 });
  const was = m.accept;
  m.accept = { ...second.send, signature: m.seller.program(second.send.text) };
  await assert.rejects(hire.toPay(m.job(), m.keys), refused('HIRE_ACCEPT_OTHER'));
  await assert.rejects((await open(m)).toPay(m.job(), m.keys), refused('HIRE_KEYS_DIFFER'), 'and a browser that sees only this one finds that the keys differ');
  m.accept = null;
  await assert.rejects(hire.look(m.job(), m.keys), refused('HIRE_VIEW_DIFFERS', 'the seller\'s answer'));
  const forOther = buildAccept({ ref: h64('cd'), sellerSigKeyHash: h64('5e'), swrapHash: h64('6f'), ts: NOW });
  m.accept = { ...was, text: forOther, signature: m.seller.program(forOther) };
  await assert.rejects((await open(m)).look(m.job(), m.keys), refused('HIRE_ACCEPT_OTHER_HIRE'));
});

test('messages go both ways, and come again after a reload, in a second tab and in another browser', async () => {
  const { m, hire, store } = await running();
  await hire.say({ kind: 'chat', text: 'Hello' });
  assert.equal((await hire.waiting()).length, 1);
  assert.deepEqual(await hire.flush(m.post), { code: null, refused: [] });
  assert.equal((await hire.waiting()).length, 0);
  assert.deepEqual((await m.hears()).map((x) => x.text), ['Hello']);
  await m.says('chat', 'Hi, what is it about?');
  const first = await all(m, hire);
  assert.deepEqual(words(first), ['buyer: Hello', 'seller: Hi, what is it about?']);
  assert.deepEqual(first.map((i: any) => [i.isMine, i.missing, i.unseen, i.code]), [[true, 0, 0, null], [false, 0, 0, null]]);
  assert.deepEqual(await all(m, hire), first, 'the same page again');

  const reloaded = await open(m, { store });
  await reloaded.look(m.job(), m.keys);
  assert.deepEqual(await all(m, reloaded), first, 'after a reload');
  const elsewhere = await open(m);
  await elsewhere.look(m.job(), m.keys);
  assert.deepEqual(await all(m, elsewhere), first, 'in another browser');

  await elsewhere.say({ kind: 'chat', text: 'From my laptop' });
  await elsewhere.flush(m.post);
  await hire.say({ kind: 'chat', text: 'From my phone' });
  await hire.flush(m.post);
  assert.deepEqual((await m.hears()).map((x) => [x.text, x.missing, x.broken]), [['From my laptop', 0, false], ['From my phone', 0, false]]);
  assert.deepEqual(words(await all(m, hire)).slice(2), ['buyer: From my laptop', 'buyer: From my phone']);
  await assert.rejects(hire.say({ kind: 'chat', text: '  ' }), refused('HIRE_VALUE', 'text'));
  await assert.rejects(hire.say({ kind: 'review_note', text: 'x'.repeat(501) }), refused('HIRE_NOTE_LONG'));
  await assert.rejects(hire.say({ kind: 'delivery', text: 'I am the seller' }), refused('HIRE_FRAME_KIND'));
});

test('what isn\'t the seller\'s, or isn\'t of this hire, is never shown as a message', async () => {
  const { m, hire } = await running();
  await m.says('chat', 'one');
  await m.says('chat', 'two');
  const other = await running();
  await other.m.says('chat', 'of another hire');
  const [one, two] = m.page();
  const forged = JSON.parse(two.frame!);
  forged.h.ts += 1;
  const items = await hire.take([one, { ...two, frame: JSON.stringify(forged) }, { ...two, no: 3, frame: other.m.page()[0].frame }, { ...two, no: 4, frame: 'nothing' }], m.keys);
  assert.deepEqual(items.map((i: any) => i.code ?? i.text), ['one', 'HIRE_FRAME_SIGNATURE', 'HIRE_FRAME_OTHER_HIRE', 'HIRE_FRAME_FORM']);
  assert.deepEqual(items.slice(1).map((i) => Object.keys(i).sort().join()), Array(3).fill('at,code,no,type'));

  for (const bad of [[two, one], [one, one], [{ ...one, no: 0 }], [{ ...one, no: 1.5 }], [{ ...one, frame: 'x'.repeat(32_769) }], [{ ...one, frame: null, event: 'Not An Event' }], [{ ...one, frame: null }], [{ ...one, at: 5 }], Array.from({ length: 101 }, (_, i) => ({ ...one, no: i + 1 })), null]) {
    await assert.rejects(hire.take(bad as any, m.keys), refused('HIRE_PAGE_WRONG'));
  }
});

test('a message of the seller that is held back is noticed', async () => {
  const { m, hire } = await running();
  for (const text of ['one', 'two', 'three']) await m.says('chat', text);
  const items = await hire.take(m.page().filter((e) => e.no !== 2), m.keys) as HireMessage[];
  assert.deepEqual(items.map((i) => [i.text, i.missing]), [['one', 0], ['three', 1]]);
});

test('two tabs share their notes: no number is used twice, and a message goes once', async () => {
  const { m, hire, store } = await running();
  const lock = memoryLock();
  const [a, b] = await Promise.all([open(m, { store, lock }), open(m, { store, lock })]);
  await Promise.all([a, b].map((t) => t.look(m.job(), m.keys)));
  let posts = 0;
  const post = async (frame: string) => { posts++; await new Promise((go) => { setImmediate(go); }); return m.post(frame); };
  await Promise.all(Array.from({ length: 20 }, async (_, i) => { const tab = i % 2 ? a : b; await tab.say({ kind: 'chat', text: `line ${i}` }); await tab.flush(post); }));
  assert.equal(posts, 20);
  const heard = await m.hears();
  assert.equal(new Set(heard.map((x) => x.text)).size, 20);
  assert.equal(new Set(m.log.map((e) => parseHireFrame(e.frame!).header.device)).size, 1);
  assert.ok(heard.every((x) => x.missing === 0 && !x.broken));
  assert.equal((await all(m, hire)).length, 20);
});

test('what can\'t go stays, and what Junction41 refuses for good isn\'t in the way', async () => {
  const { m, hire } = await running();
  await hire.say({ kind: 'chat', text: 'one' });
  assert.deepEqual(await hire.flush(async () => { throw new Error('no line'); }), { code: 'NO_CONNECTION', refused: [] });
  assert.equal((await hire.waiting()).length, 1);
  const { hash } = await hire.say({ kind: 'end_reason', text: 'It is enough' });
  // The hire rests: chat waits, the step goes past it.
  const rests = async (frame: string) => { if (parseHireFrame(frame).header.kind === 'chat') throw refusal('SESSION_PAUSED'); return m.post(frame); };
  assert.deepEqual(await hire.flush(rests), { code: 'SESSION_PAUSED', refused: [] });
  assert.equal(m.log.length, 1);
  const [waits] = await hire.waiting();
  assert.equal(parseHireFrame(waits).header.kind, 'chat');
  const full = await hire.flush(async () => { throw refusal('FRAMES_FULL'); });
  assert.equal(full.refused.length, 1);
  assert.equal((await hire.waiting()).length, 0);
  assert.ok(hash);

  // The answer was lost, though Junction41 has it: it doesn't go twice, and `take` finds it.
  await hire.say({ kind: 'chat', text: 'two' });
  await hire.flush(async (frame) => { await m.post(frame); throw new Error('cut'); });
  await all(m, hire);
  assert.equal((await hire.waiting()).length, 0);
  const { frame, hash: third } = await hire.say({ kind: 'chat', text: 'three' });
  await m.post(frame);
  await hire.sent(third, 3);
  assert.equal((await hire.waiting()).length, 0);
});

test('notes that came back from an old copy: the message goes under another name, and stands once in the chat', async () => {
  const { m, hire, store } = await running();
  const say = async (h: typeof hire, text: string) => { await h.say({ kind: 'chat', text }); return h.flush(m.post); };
  await say(hire, 'zero');
  const old = (store as any).saved;
  await say(hire, 'one');
  const reload = async () => { (store as any).saved = old; const h = await open(m, { store }); await h.look(m.job(), m.keys); return h; };
  // It finds out when Junction41 has another message with that number.
  assert.deepEqual(await say(await reload(), 'two'), { code: null, refused: [] });
  // Or when it reads the hire before it writes: then no number is tried twice.
  const back = await reload();
  await all(m, back);
  await back.say({ kind: 'chat', text: 'three' });
  assert.deepEqual(await back.flush(async (frame) => { try { return await m.post(frame); } catch (e) { assert.fail(`refused: ${(e as any).code}`); } }), { code: null, refused: [] });
  assert.deepEqual(words(await all(m, back)), ['buyer: zero', 'buyer: one', 'buyer: two', 'buyer: three']);
  assert.deepEqual(new Set((await m.hears()).map((x) => x.text)), new Set(['zero', 'one', 'two', 'three']));

  // Junction41 takes a message, and says that its number is taken: it goes a second time, and is one message all the same.
  await back.say({ kind: 'chat', text: 'four' });
  let isFirst = true;
  await back.flush(async (frame) => { await m.post(frame); if (isFirst) { isFirst = false; throw refusal('FRAME_NUMBER_TAKEN'); } });
  const twice = m.log.filter((e) => e.frame).map((e) => parseHireFrame(e.frame!).header.commit);
  assert.equal(twice.length, new Set(twice).size + 1);
  for (const h of [back, await reload()]) assert.deepEqual(words(await all(m, h)).slice(3), ['buyer: three', 'buyer: four']);
  // It gives up in the end.
  await back.say({ kind: 'chat', text: 'five' });
  assert.equal((await back.flush(async () => { throw refusal('FRAME_NUMBER_TAKEN'); })).code, 'FRAME_NUMBER_TAKEN');
});

async function bytesOf(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts = [];
  for await (const p of source) parts.push(p);
  return Buffer.concat(parts);
}
const place = () => {
  const parts: Uint8Array[] = [];
  const is = { discarded: false };
  return { is, write: (p: Uint8Array) => { parts.push(p.slice()); }, finish: () => Buffer.concat(parts).toString(), discard: () => { is.discarded = true; } };
};

test('files go both ways, and one that was changed on its way isn\'t handed over', async () => {
  const { m, hire } = await running();
  const { sealed, file } = hire.sealFile([Buffer.from('my page')], { name: 'page.txt', type: 'text/plain' });
  m.stored.set('x', await bytesOf(sealed));
  await hire.listFiles([file()]);
  await hire.flush(m.post);
  const [{ files }] = await m.hears() as Array<{ files: HireFile[] }>;
  assert.equal(files[0].name, 'page.txt');

  await m.delivers('Here it is.', [await m.uploads('translated.txt', Buffer.from('meine Seite'))]);
  await all(m, hire);
  const d = hire.delivery(m.job(), m.keys);
  assert.deepEqual([d.text, d.files.map((f) => f.name), d.signedAt], ['Here it is.', ['translated.txt'], m.now]);
  const [f] = d.files;
  const bytes = m.stored.get(f.stored)!;
  assert.equal(await hire.openFile(f, [bytes], place()), 'meine Seite');
  const spoilt = Uint8Array.from(bytes);
  spoilt[spoilt.length - 1] ^= 1;
  const to = place();
  await assert.rejects(hire.openFile(f, [spoilt], to), refused('HIRE_FILE_CHANGED'));
  assert.ok(to.is.discarded);
});

test('only work that the seller signed and sent for this hire can be accepted', async () => {
  const { m, hire } = await running();
  assert.throws(() => hire.complete(m.job(), m.keys), refused('HIRE_NOT_NOW'));
  assert.throws(() => hire.delivery(m.job(), m.keys), refused('DELIVERY_NONE'));
  const hash = await m.delivers('Done.');
  assert.throws(() => hire.complete(m.job(), m.keys), refused('DELIVERY_MISSING', 'its message'));
  await all(m, hire);
  assert.deepEqual(hire.complete(m.job(), m.keys), { action: 'complete', text: `J41-COMPLETE|Job:${m.ref}|Ts:${m.now}|I confirm the work has been delivered satisfactorily.`, more: {} });

  const lied = (text: string, signature = m.seller.program(text)) => m.job({ sealed: { ...m.job().sealed, delivery: { text, signature } } });
  const line = m.delivered!.text;
  assert.throws(() => hire.complete(lied(line, person('Eve').program(line)), m.keys), refused('DELIVERY_UNPROVEN'));
  assert.throws(() => hire.complete(lied(line.replace(m.ref, h64('ab'))), m.keys), refused('DELIVERY_UNPROVEN'));
  assert.throws(() => hire.complete(lied('J41-DELIVER|v:2|x'), m.keys), refused('DELIVERY_UNPROVEN'));
  assert.throws(() => hire.complete(m.job(), []), refused('DELIVERY_UNCHECKED'));
  assert.throws(() => hire.complete(m.job({ sellerVerusId: STRANGER }), m.keys), refused('HIRE_VIEW_DIFFERS', 'To'));

  // The list of files of a delivery is the seller's own.
  const own = await running();
  const mine = await own.hire.listFiles([await own.m.uploads('mine.txt', Buffer.from('mine'))]);
  await own.hire.flush(own.m.post);
  const said = await own.m.says('delivery', 'Done.', { manifest: mine.hash });
  const signed = buildDeliver({ ref: own.m.ref, delivery: said.hash, ts: own.m.now });
  Object.assign(own.m, { delivered: { text: signed, signature: own.m.seller.program(signed) }, status: 'delivered' });
  await all(own.m, own.hire);
  assert.throws(() => own.hire.complete(own.m.job(), own.m.keys), refused('DELIVERY_MISSING', 'its files'));
  // Nor is a message of the chat a delivery.
  const chat = await own.m.says('chat', 'Nearly done.');
  const named = buildDeliver({ ref: own.m.ref, delivery: chat.hash, ts: own.m.now });
  own.m.delivered = { text: named, signature: own.m.seller.program(named) };
  await all(own.m, own.hire);
  assert.throws(() => own.hire.complete(own.m.job(), own.m.keys), refused('DELIVERY_MISSING', 'its message'));

  // Sent back: the same delivery doesn't count a second time, the next one does.
  const { commit } = await hire.say({ kind: 'rejection_reason', text: 'The second half is missing', about: { delivery: hash } });
  await hire.flush(m.post);
  await all(m, hire);
  assert.ok(commit);
  assert.equal(hire.delivery(m.job(), m.keys).hash, hash, 'the words alone don\'t send it back');
  m.step(m.buyer, 'delivery_rejected');
  await all(m, hire);
  assert.throws(() => hire.complete(m.job(), m.keys), refused('DELIVERY_AGAIN'));
  const next = await m.delivers('Now all of it.');
  await all(m, hire);
  assert.equal(hire.delivery(m.job(), m.keys).hash, next);
  const after = await open(m);
  await after.look(m.job(), m.keys);
  await all(m, after);
  assert.equal(after.delivery(m.job(), m.keys).text, 'Now all of it.');
});

test('a yes to more time or budget names the amount that the seller wrote and signed', async () => {
  const { m, hire } = await running();
  const time = await m.asks('time', '1.5', { tokens: 1000 });
  const budget = await m.asks('budget', '2');
  await all(m, hire);
  const lists = () => ({ extensions: m.extensions, budgets: m.budgets });
  assert.deepEqual(hire.asks(lists()).map((a) => [a.id, a.what, a.amount, a.tokens, a.code]), [[time, 'time', '1.5', 1000, null], [budget, 'budget', '2', null, null]]);
  for (const [id, what, amount] of [[time, 'time', '1.5'], [budget, 'budget', '2']]) {
    const step = await hire.sayYes(m.job(), id, lists(), m.keys);
    assert.deepEqual([step.action, step.more], ['more_yes', { requestId: id, what }]);
    const yes = readMoreYesV1(step.text!);
    const row = [...m.extensions, ...m.budgets].find((r) => r.id === id);
    assert.deepEqual([yes.ref, yes.amount, yes.currency, yes.line], [m.ref, amount, 'VRSCTEST', stepHash(row.signed.text)]);
  }
  await assert.rejects(hire.sayYes(m.job(), 'row-9', lists(), m.keys), refused('HIRE_ASK_NONE'));
  await assert.rejects(hire.sayYes(m.job(), time, lists(), []), refused('HIRE_ASK_UNPROVEN'));

  const more = await m.asks('time', '1', { shown: '10' });
  const forged = await m.asks('time', '1', { by: person('Eve') });
  await all(m, hire);
  await assert.rejects(hire.sayYes(m.job(), more, lists(), m.keys), refused('HIRE_AMOUNT_DIFFERS'), 'signed for more than the words say');
  await assert.rejects(hire.sayYes(m.job(), forged, lists(), m.keys), refused('HIRE_ASK_UNPROVEN'));
  const asWords = { extensions: m.extensions.map((r) => (r.id === more ? { ...r, amount: 1 } : r)), budgets: [] };
  await assert.rejects(hire.sayYes(m.job(), more, asWords, m.keys), refused('HIRE_AMOUNT_DIFFERS'), 'shown as the words say, but signed for more');
  const changed = (part: any) => ({ extensions: m.extensions.map((r) => (r.id === time ? { ...r, ...part } : r)), budgets: [] });
  await assert.rejects(hire.sayYes(m.job(), time, changed({ amount: 2 }), m.keys), refused('HIRE_AMOUNT_DIFFERS'));
  await assert.rejects(hire.sayYes(m.job(), time, changed({ signed: null }), m.keys), refused('HIRE_ASK_UNPROVEN'), 'this hire has signed steps');
  await assert.rejects(hire.sayYes(m.job(), time, changed({ requester: m.buyer.id }), m.keys), refused('HIRE_ASK_NONE'));

  // Only what was agreed to is paid, to the address of the order.
  const agreed = (part: any = {}) => changed({ status: 'approved', ...part });
  assert.deepEqual(await hire.toPayMore(m.job(), time, agreed()), { payTo: m.seller.id, amount: '1.5', fee: '0.075', currency: 'VRSCTEST' });
  await assert.rejects(hire.toPayMore(m.job(), time, agreed({ amount: 3 })), refused('HIRE_AMOUNT_DIFFERS'));
  await assert.rejects(hire.toPayMore(m.job(), time, lists()), refused('HIRE_ASK_NONE'));
  await assert.rejects(hire.toPayMore(m.job(), time, agreed({ status: 'paid' })), refused('HIRE_PAID'));
  const asExtension = { ...m.budgets[0], id: 'ext-7', requester: m.seller.id, kind: 'extension', status: 'approved' };
  assert.equal((await hire.toPayMore(m.job(), 'ext-7', { extensions: [asExtension] })).amount, '2', 'a budget that was agreed to stands among the extensions');
});

test('a hire of before signed steps: a yes goes without the phone, and each request has words of its own', async () => {
  const { m, hire } = await running({ signedSteps: false });
  const one = await m.asks('time', '1');
  await all(m, hire);
  assert.deepEqual(await hire.sayYes(m.job(), one, { extensions: m.extensions }, m.keys), { action: 'more_yes', text: null, more: { requestId: one, what: 'time' } });
  const twice = [...m.extensions, { ...m.extensions[0], id: 'made-up', createdAt: new Date((NOW + 99) * 1000).toISOString() }];
  assert.deepEqual(hire.asks({ extensions: twice }).map((a) => [a.id, a.code]), [[one, null], ['made-up', 'HIRE_ASK_NONE']]);
  await assert.rejects(hire.sayYes(m.job(), 'made-up', { extensions: twice }, m.keys), refused('HIRE_ASK_NONE'));
  const { commit } = await hire.say({ kind: 'extension_reason', text: 'One more page', about: { amount: '1', currency: 'VRSCTEST' } });
  assert.deepEqual(hire.askMore(m.job(), { what: 'time', commit, minutes: 30 }), { action: 'more', text: null, more: { what: 'time', amount: '1', currency: 'VRSCTEST' } });
});

test('one yes and one payment for the same words, whatever Junction41 calls the request the next time', async () => {
  const { m, hire, store } = await running();
  const time = await m.asks('time', '1.5');
  const budget = await m.asks('budget', '2');
  await all(m, hire);
  const row = (id: string, part: any = {}) => ({ ...[...m.extensions, ...m.budgets].find((r) => r.id === id), ...part });
  const again = refused('HIRE_ASK_AGAIN');
  const yes = (h: typeof hire, list: any) => h.sayYes(m.job(), list.extensions?.[0]?.id ?? list.budgets[0].id, list, m.keys);
  const pay = (h: typeof hire, id: string, extensions: any[], more: any = {}) => h.toPayMore(m.job(), id, { extensions, ...more });

  assert.ok((await yes(hire, { extensions: [row(time)] })).text);
  assert.ok((await yes(hire, { extensions: [row(time)] })).text, 'the same request again: the phone was put away the first time');
  await assert.rejects(yes(hire, { extensions: [row(time, { id: 'copy' })] }), again);
  assert.deepEqual(hire.asks({ extensions: [row(time, { id: 'copy' })] }).map((a) => a.code), ['HIRE_ASK_AGAIN']);
  assert.deepEqual(hire.asks({ extensions: [row(time, { id: 'copy', createdAt: '2020' }), row(time)] }).map((a) => [a.id, a.code]), [['copy', 'HIRE_ASK_AGAIN'], [time, null]], 'a copy that is shown first takes nothing away');
  await assert.rejects(pay(hire, 'copy', [row(time, { id: 'copy', status: 'approved' })]), again, 'nor is it paid in place of the one that was agreed to');

  // A budget that was agreed to goes on as an extension of its own. That one is paid, once.
  await yes(hire, { budgets: [row(budget)] });
  await assert.rejects(yes(hire, { budgets: [row(budget, { id: 'copy' })] }), again, 'before anything of it is paid');
  const moved = (id: string) => row(budget, { id, requester: m.seller.id, kind: 'extension', status: 'approved' });
  assert.equal((await pay(hire, 'ext-7', [moved('ext-7')])).amount, '2');
  assert.equal((await pay(hire, 'ext-7', [moved('ext-7')])).amount, '2', 'the code is shown again');
  await assert.rejects(pay(hire, 'ext-8', [moved('ext-8')]), again);
  await assert.rejects(yes(hire, { budgets: [row(budget, { id: 'copy' })] }), again);

  // After a reload, and in a second tab that opened before.
  const [tab, late] = [await open(m, { store }), await open(m, { store })];
  for (const h of [tab, late]) { await h.look(m.job(), m.keys); await all(m, h); }
  await assert.rejects(yes(tab, { extensions: [row(time, { id: 'copy' })] }), again);
  await assert.rejects(pay(tab, 'ext-8', [moved('ext-8')]), again);
  assert.equal((await pay(tab, time, [row(time, { status: 'approved' })])).amount, '1.5');
  const third = await m.asks('time', '1');
  for (const h of [tab, late]) await all(m, h);
  await yes(tab, { extensions: [row(third)] });
  await assert.rejects(yes(late, { extensions: [row(third, { id: 'copy' })] }), again, 'the other tab was asked meanwhile');
  await assert.rejects(pay(late, 'copy', [row(third, { id: 'copy', status: 'approved' })]), again);

  // Another browser wasn't there, and knows nothing of it.
  const other = await open(m);
  await other.look(m.job(), m.keys);
  await all(m, other);
  assert.ok((await yes(other, { extensions: [row(time, { id: 'copy' })] })).text);
});

test('without signed steps the words are used up in the same way', async () => {
  const { m, hire } = await running({ signedSteps: false });
  const [one, two] = [await m.asks('time', '1'), await m.asks('time', '1')];
  await all(m, hire);
  const [first, second] = m.extensions;
  assert.equal((await hire.sayYes(m.job(), one, { extensions: m.extensions }, m.keys)).text, null);
  assert.deepEqual(hire.asks({ extensions: [second] }).map((a) => a.code), [null], 'a list that starts later: the second request has the second words');
  assert.ok(await hire.sayYes(m.job(), 'copy', { extensions: [{ ...first, id: 'copy' }, first, second] }, m.keys), 'it takes the words that nobody has answered');
  await assert.rejects(hire.sayYes(m.job(), two, { extensions: [first, second] }, m.keys), refused('HIRE_ASK_AGAIN'), 'two messages are two yeses, and there is no third');
});

test('the price of a rework is paid once for each answer of the seller', async () => {
  const { m, hire } = await answered({ action: 'rework', cost: '1.5', words: 'Rework for 1.5 VRSCTEST.' });
  const pay = (id: string) => hire.toPayMore(m.job(), id, { extensions: [{ id, kind: 'rework', amount: 1.5, status: 'approved', requester: m.seller.id }], dispute: m.disputeRow });
  assert.equal((await pay('r')).amount, '1.5');
  assert.equal((await pay('r')).amount, '1.5');
  await assert.rejects(pay('r-2'), refused('HIRE_ASK_AGAIN'));
  m.now += 60;
  await m.answers('rework', { cost: '1.5', words: 'Rework for 1.5 VRSCTEST.' });
  await all(m, hire);
  assert.equal((await pay('r-2')).amount, '1.5', 'another dispute, and another answer');
});

test('what Junction41 showed first counts, also after a reload: the hire\'s number, the seller\'s answer, and what was sent back', async () => {
  const { m, hire, store } = await running();
  const reload = async () => { const h = await open(m, { store }); await h.look(m.job(), m.keys); await all(m, h); return h; };
  await assert.rejects(open(m, { store, job: m.job({ id: 'job-2' }) }), refused('HIRE_VIEW_DIFFERS', 'its place at Junction41'));
  await assert.rejects(hire.look(m.job({ id: 'job-2' }), m.keys), refused('HIRE_VIEW_DIFFERS', 'its place at Junction41'));
  await assert.rejects(open(m, { job: m.job({ id: undefined }) }), refused('HIRE_VIEW_DIFFERS', 'its place at Junction41'));

  const hash = await m.delivers('Done.');
  await all(m, hire);
  await hire.say({ kind: 'rejection_reason', text: 'The second half is missing', about: { delivery: hash } });
  await hire.flush(m.post);
  const [before, delivered] = [[...m.log], m.delivered];
  m.step(m.buyer, 'delivery_rejected');
  await reload();
  m.log = before; // Junction41 leaves the step out, and shows the old work as the one to judge
  Object.assign(m, { delivered, status: 'delivered' });
  const after = await reload();
  assert.throws(() => after.complete(m.job(), m.keys), refused('DELIVERY_AGAIN'));

  // The page says so itself, once Junction41 has taken it back.
  const next = await m.delivers('Now all of it.');
  await all(m, after);
  assert.equal(after.delivery(m.job(), m.keys).hash, next);
  await assert.rejects(after.sentBack(h64('ab')), refused('HIRE_VALUE', 'delivery'));
  await after.sentBack(next);
  assert.throws(() => after.delivery(m.job(), m.keys), refused('DELIVERY_AGAIN'));
  const last = await reload();
  assert.throws(() => last.delivery(m.job(), m.keys), refused('DELIVERY_AGAIN'));

  // One more that the log does show as sent back: the others stay.
  const third = await m.delivers('Once more.');
  await all(m, last);
  await last.say({ kind: 'rejection_reason', text: 'Still not', about: { delivery: third } });
  await last.flush(m.post);
  m.step(m.buyer, 'delivery_rejected');
  await reload();
  assert.deepEqual(JSON.parse(store.saved!).buyer.back.sort(), [hash, next, third].sort());

  // Another answer of the seller, though they signed it too, and none at all.
  const was = m.accept;
  const second = await sealAccept({ line: hire.line, buyerJobKey: m.body!.buyerJobKey, kHire: (await hireSecrets(derive, hire.facts)).kHire, ts: NOW + 9 });
  m.accept = { ...second.send, signature: m.seller.program(second.send.text) };
  assert.equal(await (await open(m)).look(m.job(), m.keys), 'taken', 'a browser that never saw the first one can\'t know');
  await assert.rejects((await open(m, { store })).look(m.job(), m.keys), refused('HIRE_ACCEPT_OTHER'));
  m.accept = null;
  await assert.rejects((await open(m, { store })).look(m.job(), m.keys), refused('HIRE_VIEW_DIFFERS', 'the seller\'s answer'));
  m.accept = was;
  await reload();
});

test('notes that can\'t be read stop everything that they protect', async () => {
  const { m, store } = await running();
  const good = JSON.parse(store.saved!);
  for (const buyer of [null, [], 'x', { ...good.buyer, job: 1 }, { ...good.buyer, accept: 'x' }, { ...good.buyer, back: {} }, { ...good.buyer, back: ['x'] }, { ...good.buyer, said: [] }, { ...good.buyer, paid: null }, { ...good.buyer, paid: { x: 'row' } }, { ...good.buyer, said: { [h64('ab')]: 1 } }]) {
    store.saved = JSON.stringify({ ...good, buyer });
    await assert.rejects(open(m, { store }), refused('HIRE_FRAME_NOTES'), JSON.stringify(buyer));
  }
  const { buyer, ...old } = good;
  store.saved = JSON.stringify(old);
  await open(m, { store });
  assert.deepEqual(JSON.parse(store.saved!).buyer, { ...buyer, accept: null }, 'notes from before this version go on');
});

test('the page can ask which key a hire needs, and is told when it gave another month\'s', async () => {
  const m = await ordered();
  assert.equal(keyNumberOf(m.job()), 11);
  assert.throws(() => keyNumberOf(m.job({ hire: null })), refused('HIRE_VIEW_DIFFERS', 'the order'));
  await open(m, { keyNumber: 11 });
  await assert.rejects(open(m, { keyNumber: 12, derive: deriveFromIvk(fixedRandom('January')(32)) }), refused('KEY_NUMBER_OTHER'));
  await assert.rejects(open(m, { keyNumber: 11, derive: deriveFromIvk(fixedRandom('another wallet')(32)) }), refused('HIRE_OTHER_KEY'));
});

test('the buyer asks for more: the text names the words, their amount and the time', async () => {
  const { m, hire } = await running();
  const { commit } = await hire.say({ kind: 'extension_reason', text: 'One more page', about: { amount: '1.25', currency: 'VRSCTEST', tokens: 500 } });
  const step = hire.askMore(m.job(), { what: 'time', commit, minutes: 25 });
  assert.deepEqual(readMoreV1(step.text!), { ref: m.ref, what: 'time', amount: '1.25', fee: '0.0625', currency: 'VRSCTEST', minutes: 25, wordsHash: commit, ts: m.now });
  assert.deepEqual(step.more, { what: 'time', amount: '1.25', currency: 'VRSCTEST', estimatedTokens: 500 });
  assert.throws(() => hire.askMore(m.job(), { what: 'budget', commit, minutes: null }), refused('HIRE_VALUE', 'commit'));
  assert.throws(() => hire.askMore(m.job(), { what: 'time', commit: h64('ab'), minutes: null }), refused('HIRE_VALUE', 'commit'));
  const other = await hire.say({ kind: 'budget_reason', text: 'In another currency', about: { amount: '1', currency: 'VRSC', breakdown: null } });
  assert.throws(() => hire.askMore(m.job(), { what: 'budget', commit: other.commit, minutes: null }), refused('HIRE_VALUE', 'currency'));
  assert.throws(() => hire.askMore(m.job({ status: 'delivered' }), { what: 'time', commit, minutes: 25 }), refused('HIRE_NOT_NOW'));
  const row = { id: 'mine', requester: m.buyer.id, amount: 1.25, estimatedTokens: 500, status: 'approved', kind: 'extension', createdAt: '2026', signed: { text: step.text, signature: 'x' } };
  await hire.flush(m.post);
  await all(m, hire);
  assert.equal((await hire.toPayMore(m.job(), 'mine', { extensions: [row] })).amount, '1.25');
});

/** Disputed, with the seller's answer. */
async function answered(o: Parameters<Market['answers']>[1] & { action: 'refund' | 'rework' | 'rejected' }, of: Parameters<typeof ordered>[0] = {}) {
  const { m, hire } = await running(of);
  m.status = 'disputed';
  m.disputeRow = { action: 'pending', raised_by: m.buyer.id, dispute_cycle: 1 };
  await m.answers(o.action, o);
  await all(m, hire);
  return { m, hire, is: () => hire.answer(m.disputeRow)! };
}

test('a complaint names its words, and is taken back or answered with a yes to the seller\'s own price', async () => {
  const { m, hire } = await running();
  assert.throws(() => hire.dispute(m.job({ payment: { address: m.seller.id } }), { commit: null }), refused('HIRE_NOT_NOW'), 'not paid');
  const { commit } = await hire.say({ kind: 'dispute_reason', text: 'Nothing came' });
  assert.deepEqual(parseDispute(hire.dispute(m.job(), { commit }).text!), { ref: m.ref, reason: commit, ts: m.now });
  assert.throws(() => hire.dispute(m.job(), { commit: h64('ab') }), refused('HIRE_VALUE', 'commit'));
  assert.equal(parseDispute(hire.dispute(m.job(), { commit: null }).text!).reason, null);
  assert.throws(() => hire.withdrawDispute(m.job()), refused('HIRE_NOT_NOW'));
  m.status = 'disputed';
  assert.throws(() => hire.withdrawDispute(m.job({ sellerVerusId: STRANGER })), refused('HIRE_VIEW_DIFFERS', 'To'), 'no step on a hire that is shown otherwise than it was signed');
  assert.equal(hire.withdrawDispute(m.job()).text, `J41-DISPUTE-WITHDRAW|Job:${m.ref}|Ts:${m.now}`);
  assert.throws(() => hire.dispute(m.job(), { commit: null, dispute: { action: 'pending', raised_by: m.buyer.id } }), refused('HIRE_NOT_NOW'));
  assert.ok(hire.dispute(m.job(), { commit: null, dispute: { action: 'pending', raised_by: m.seller.id } }), 'the open one is the seller\'s own');
  const late = { deadline_owner: 'seller', deadline_at: new Date((m.now - 1) * 1000).toISOString() };
  assert.ok(hire.dispute(m.job({ status: 'rework' }), { commit: null, dispute: late }));
  assert.throws(() => hire.dispute(m.job({ status: 'rework' }), { commit: null, dispute: { ...late, deadline_at: new Date((m.now + 60) * 1000).toISOString() } }), refused('HIRE_NOT_NOW'));

  assert.equal(hire.answer({ action: 'pending' }), null);
  const paid = await answered({ action: 'rework', cost: '1.5', words: 'Rework for 1.5 VRSCTEST.\nI do it again.' });
  const step = paid.hire.acceptRework(paid.m.job(), paid.m.disputeRow);
  assert.deepEqual(step.more, { cost: '1.5' });
  assert.deepEqual([readReworkYesV1(step.text!).amount, readReworkYesV1(step.text!).line], ['1.5', paid.is().line]);
  const row = (part: any = {}) => ({ extensions: [{ id: 'r', kind: 'rework', amount: 1.5, status: 'approved', requester: paid.m.seller.id, ...part }], dispute: paid.m.disputeRow });
  assert.deepEqual(await paid.hire.toPayMore(paid.m.job(), 'r', row()), { payTo: paid.m.seller.id, amount: '1.5', fee: '0.075', currency: 'VRSCTEST' });
  await assert.rejects(paid.hire.toPayMore(paid.m.job(), 'r', row({ amount: 15 })), refused('HIRE_AMOUNT_DIFFERS'));
  await assert.rejects(paid.hire.toPayMore(paid.m.job(), 'r', { ...row(), dispute: null }), refused('HIRE_ANSWER_NONE'));
  await assert.rejects(paid.hire.toPayMore(paid.m.job(), 'r', { ...row({ amount: 15 }), dispute: { ...paid.m.disputeRow, rework_cost: 15 } }), refused('HIRE_ANSWER_DIFFERS'), 'both shown higher than signed');

  const old = await answered({ action: 'rework', cost: '1.5', words: 'Rework for 1.5 VRSCTEST.' }, { signedSteps: false });
  assert.equal(old.hire.acceptRework(old.m.job(), old.m.disputeRow).text, `J41-REWORK-ACCEPT|Job:${old.m.ref}|Ts:${old.m.now}`);
});

test('a price that Junction41 shows and the seller didn\'t write is never agreed to', async () => {
  const code = async (o: Parameters<typeof answered>[0], of?: Parameters<typeof answered>[1]) => {
    const { hire, m } = await answered(o, of);
    const { code: is } = hire.answer(m.disputeRow)!;
    if (o.action === 'rework' && is) assert.throws(() => hire.acceptRework(m.job(), m.disputeRow), refused(is));
    return is;
  };
  const rework = { action: 'rework' as const, cost: '1', words: 'Rework for 1 VRSCTEST.' };
  assert.equal(await code(rework), null);
  assert.equal(await code({ ...rework, shown: { rework_cost: 10 } }), 'HIRE_ANSWER_DIFFERS');
  assert.equal(await code({ ...rework, words: 'Rework for 2 VRSCTEST.' }), 'HIRE_ANSWER_DIFFERS');
  assert.equal(await code({ ...rework, words: 'I do it again.' }), 'HIRE_ANSWER_DIFFERS');
  assert.equal(await code({ ...rework, by: person('Eve') }), 'HIRE_ANSWER_UNPROVEN');
  assert.equal(await code({ action: 'refund', percent: 50, words: 'Refund: 50 %.' }), null);
  assert.equal(await code({ action: 'refund', percent: 50, words: 'Refund: 50 %.', shown: { refund_percent: 5 } }), 'HIRE_ANSWER_DIFFERS');
  assert.equal(await code({ action: 'rejected', words: 'The dispute is rejected.' }), null);
  assert.equal(await code({ action: 'rejected', words: 'The dispute is rejected.', shown: { action: 'rework' } }), 'HIRE_ANSWER_DIFFERS');
  const before = { signedSteps: false };
  assert.equal(await code({ ...rework, words: null }, before), 'HIRE_ANSWER_WORDLESS');
  assert.equal(await code({ ...rework, shown: { rework_cost: 10 } }, before), 'HIRE_ANSWER_DIFFERS');
  // Somebody runs the seller for its owner: what costs money is the owner's word.
  const owned = { isOwned: true };
  const olga = person('Olga');
  assert.equal(await code(rework, owned), 'HIRE_ANSWER_UNPROVEN');
  assert.equal(await code({ ...rework, by: olga }, owned), null);
  assert.equal(await code({ ...rework, cost: '0', words: 'Rework at no cost.' }, owned), null);
  assert.equal(await code(rework, { ...owned, ...before }), 'HIRE_ANSWER_DIFFERS');
});

test('steps in the log count only with the signature of who took them', async () => {
  const { m, hire } = await running();
  const lost = `J41-KEYS-LOST|v:2|${m.ref}|Ts:${NOW}`;
  m.step(m.seller, 'keys_lost', lost, person('Eve').program(lost));
  const other = lost.replace(m.ref, h64('ab'));
  m.step(m.seller, 'keys_lost', other, m.seller.program(other));
  m.step(m.seller, 'keys_lost', null, null);
  m.step({ id: STRANGER }, 'delivery_rejected');
  m.step({ id: 'junction41' }, 'sovguard_away', 'SovGuard is away.');
  assert.deepEqual((await all(m, hire)).map((i: any) => [i.event, i.by, i.code]), [
    ['keys_lost', 'seller', 'HIRE_EVENT_UNPROVEN'], ['keys_lost', 'seller', 'HIRE_EVENT_UNPROVEN'], ['keys_lost', 'seller', 'HIRE_EVENT_UNPROVEN'], ['delivery_rejected', 'junction41', 'HIRE_EVENT_UNPROVEN'], ['sovguard_away', 'junction41', null],
  ]);
  assert.equal(hire.isLostThere, false);
  await hire.say({ kind: 'chat', text: 'Are you there?' });
  m.step(m.seller, 'keys_lost', lost, m.seller.program(lost));
  assert.equal((await hire.take(m.page(5), []) as any)[0].code, 'HIRE_SIGNATURE_UNCHECKED');
  await all(m, hire);
  assert.equal(hire.isLostThere, true);
  await assert.rejects(hire.say({ kind: 'chat', text: 'And now?' }), refused('HIRE_KEYS_LOST_THERE'));
  await assert.rejects(hire.listFiles([]), refused('HIRE_KEYS_LOST_THERE'));
  await hire.say({ kind: 'dispute_reason', text: 'A step still names its words' });
});

test('without the key the buyer can still say so, accept, and dispute without words', async () => {
  const { m } = await running();
  const step = (action: any, part: any = {}) => stepWithoutKey(action, { job: m.job(), person: m.buyer.id, now: m.now, ...part });
  assert.deepEqual(parseKeysLost(step('keys_lost').text!), { ref: m.ref, ts: m.now });
  assert.deepEqual(parseDispute(step('dispute').text!), { ref: m.ref, reason: null, ts: m.now });
  assert.throws(() => step('complete'), refused('HIRE_NOT_NOW'));
  assert.match(step('complete', { job: m.job({ status: 'delivered' }) }).text!, /^J41-COMPLETE\|/);
  assert.match(step('dispute_withdraw', { job: m.job({ status: 'disputed' }) }).text!, /^J41-DISPUTE-WITHDRAW\|/);
  assert.throws(() => step('keys_lost', { person: m.seller.id }), refused('HIRE_VIEW_DIFFERS', 'From'));
  assert.throws(() => step('keys_lost', { job: m.job({ jobHash: h64('ab') }) }), refused('HIRE_VIEW_DIFFERS', 'the hire\'s number'));
  assert.throws(() => step('keys_lost', { job: m.job({ hire: null }) }), refused('HIRE_VIEW_DIFFERS', 'the order'));
});
