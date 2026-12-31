/** A computer and a model are hired sealed too, by the same order and with the same messages. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type OpenHire } from '../../src/browser-hire/hire';
import { offerHash, readOffer } from '../../src/offers/index';
import { makeOrder } from '../../src/browser-hire/order';
import { readSeller } from '../../src/browser-hire/seller';
import { canStep } from '../../src/hires/places';
import { readMoreV1 } from '../../src/signing/steps-v1';
import { accessText, extraKey, hireSecrets, parseHireLine, readOrderText, sshFiles, sshPublicKey } from '../../src/sealed-hire/index';
import { derive, all, open, refused } from './hires';
import { Market, memoryStore } from './market';
import { NOW } from './people';

const LISTINGS = {
  computer: { name: 'A GPU', serviceType: 'gpu-rental', word: 'computer-1' },
  model: { name: 'A model', serviceType: 'api-endpoint', word: 'model-1' },
} as const;
type Kind = keyof typeof LISTINGS;

async function market(kind: Kind, part: object = {}): Promise<Market> {
  const m = await new Market(kind).open();
  const { name, serviceType } = LISTINGS[kind];
  m.entry = { ...m.entry, name, serviceType, ...part };
  return m;
}
const read = (m: Market, reads: string[], part: Partial<Parameters<typeof readSeller>[0]> = {}) =>
  readSeller({ network: 'verustest', seller: m.seller.id, service: m.entry.name, binding: m.binding(), keys: m.seller.keys, order: m.order({ reads }), seen: null, isMarked: true, now: NOW, ...part });
const order = (m: Market, part: Partial<Parameters<typeof makeOrder>[0]> = {}) =>
  makeOrder({ derive, keyNumber: 11, buyer: m.buyer.id, from: read(m, ['hire-1', 'steps-1', LISTINGS[part.from?.kind as Kind]?.word ?? 'computer-1', 'model-1']), text: '', sovguardToBuyer: null, sovguardToSeller: null, now: NOW, ...part });

test('a seller of a computer or a model: the kind, the price, and a program that says that it can', async () => {
  for (const kind of ['computer', 'model'] as const) {
    const m = await market(kind);
    const { word } = LISTINGS[kind];
    const s = read(m, ['hire-1', 'job-4', 'helpers-1', word]);
    assert.deepEqual([s.kind, s.amount, s.fee, s.readsForm, s.readsMore, s.helpers], [kind, '3.5', '0.175', true, false, null], 'v:4 is for work alone');
    const others = ['computer-1', 'model-1', 'data-1'].filter((w) => w !== word);
    assert.throws(() => read(m, ['hire-1', ...others]), refused('SELLER_NOT_YET', word));
    assert.throws(() => read(m, []), refused('SELLER_NOT_YET', word));
    assert.throws(() => read(m, [word], { binding: null }), refused('SELLER_NOT_NOW', 'no_binding'));
  }
  const work = await new Market().open();
  assert.deepEqual([read(work, []).kind, read(work, ['job-4']).readsMore], ['work', true], 'work needs none of the three words');
  assert.equal(read(await market('model', { pricing: [] }), ['model-1']).amount, '0.0001', 'a model without a price: the least of any hire');
});

test('an offer as a node gives it back says itself what is hired and for how much', async () => {
  const { offers } = JSON.parse(readFileSync(join(__dirname, '../fixtures/offers-from-a-node.json'), 'utf8'));
  const m = await new Market().open();
  const from = (kind: string) => {
    const offer = readOffer(offers[kind]);
    assert.ok(offer.ok);
    const facts = m.order({ form: 'offer', service: offer.offer.id, value: offers[kind], termsHash: offerHash(offers[kind]), reads: ['hire-1', 'computer-1', 'model-1', 'data-1'] });
    const s = readSeller({ network: 'verustest', seller: m.seller.id, service: offer.offer.id, binding: m.binding(), keys: m.seller.keys, order: facts, seen: null, isMarked: true, now: NOW });
    return [s.service, s.kind, s.amount];
  };
  assert.deepEqual([from('agent'), from('compute'), from('model')], [['letters', 'work', '1'], ['small-box', 'computer', '2'], ['llama', 'model', '0.1']]);
  assert.deepEqual([from('data'), from('skill')].map(([, ...rest]) => rest), [['data', null], ['data', null]], 'their prices stand in the catalog');
});

test('an order for a computer holds the note and a key that comes out of the same hire', async () => {
  const m = await market('computer');
  const { line, body } = await order(m, { text: 'With CUDA 12, please.' });
  m.take(body);
  const text = await m.taken();
  const is = parseHireLine(line);
  const { jobSecret } = await hireSecrets(derive, is);
  assert.deepEqual(readOrderText('computer', text), { note: 'With CUDA 12, please.', ssh: sshPublicKey(extraKey(jobSecret, 'ssh')) });
  assert.ok(!/helpers/i.test(line) && line.startsWith('J41-JOB|v:3|'));
  assert.ok(!JSON.stringify(body).includes('ssh-ed25519'), 'nobody between the two can read it');
  assert.equal((await order(m, { text: 'x'.repeat(2000) })).line.length, line.length, 'the longest note, with the key beside it');
  const again = await order(m, { text: 'With CUDA 12, please.' });
  assert.notEqual(again.body.packet, body.packet);

  await assert.rejects(order(m, { helpers: true }), refused('HELPERS_NOT_OFFERED'));
  await assert.rejects(order(m, { text: undefined }), refused('HIRE_VALUE', 'text'));
  await assert.rejects(order(m, { text: 'x'.repeat(2001) }), refused('HIRE_TEXT_TOO_LONG'));
  await assert.rejects(order(m, { amount: 3 }), refused('SELLER_PRICE'));
});

test('an order for a model holds the words', async () => {
  const m = await market('model');
  m.take((await order(m, { text: 'About 2,000 calls a day.' })).body);
  assert.equal(await m.taken(), 'About 2,000 calls a day.');
});

/** Rented, paid and open in a browser. */
async function rented(part: Partial<OpenHire> = {}) {
  const m = await market('computer');
  m.take((await order(m, { text: 'With CUDA 12, please.' })).body);
  await m.taken();
  m.paid();
  const store = memoryStore();
  const hire = await open(m, { store, kind: 'computer', ...part });
  await hire.look(m.job(), m.keys);
  return { m, hire, store };
}
const HOST_KEY = sshPublicKey(new Uint8Array(32).fill(7));
const OTHER_KEY = sshPublicKey(new Uint8Array(32).fill(8));
const direct = { at: { host: 'gpu.example.org', port: 2222 }, hostKey: HOST_KEY, user: 'renter' };

test('the way into the computer comes with the delivery, and the files are the same in every browser', async () => {
  const { m, hire } = await rented();
  assert.equal(hire.order, 'With CUDA 12, please.', 'the words, and not the text around them');
  await all(m, hire);
  assert.equal(hire.access(), null);
  assert.throws(() => hire.sshFiles(), refused('DELIVERY_NONE'));

  await m.delivers(accessText(direct));
  await all(m, hire);
  assert.deepEqual(hire.access(), { ...direct, no: 1, isChanged: false });
  const { jobSecret } = await hireSecrets(derive, hire.facts);
  const files = hire.sshFiles();
  assert.deepEqual(files, sshFiles({ secret: extraKey(jobSecret, 'ssh'), ref: hire.ref, access: direct }));
  assert.equal(hire.delivery(m.job(), m.keys).text, accessText(direct));

  const elsewhere = await open(m, { kind: 'computer' });
  await elsewhere.look(m.job(), m.keys);
  await all(m, elsewhere);
  assert.deepEqual(elsewhere.sshFiles(), files);
});

test('the last message about the way in counts, and says when it changed', async () => {
  const { m, hire } = await rented();
  await m.delivers(accessText(direct));
  await m.says('chat', 'It is on.');
  await m.says('delivery', accessText(direct), { manifest: null });
  await all(m, hire);
  assert.deepEqual(hire.access(), { ...direct, no: 3, isChanged: false }, 'the same words again');
  const moved = { ...direct, at: 'relay' as const, hostKey: OTHER_KEY };
  await m.says('delivery', accessText(moved), { manifest: null });
  await all(m, hire);
  assert.deepEqual(hire.access(), { ...moved, no: 4, isChanged: true });
  assert.throws(() => hire.sshFiles(), refused('HIRE_VALUE', 'relay'));
  const there = { host: 'relay.example.org', port: 40001 };
  assert.ok(hire.sshFiles(there).command.endsWith(' -p 40001 renter@relay.example.org'));
  assert.ok(hire.sshFiles(there).hostFile.text.endsWith(`${OTHER_KEY}\n`));
});

test('no command is made of words that aren\'t the way into a computer, and an older one doesn\'t count in their place', async () => {
  const { m, hire } = await rented();
  await m.delivers(accessText(direct));
  await m.says('delivery', accessText(direct).replace('renter', '-lroot'), { manifest: null });
  await all(m, hire);
  assert.throws(() => hire.access(), refused('HIRE_ACCESS_FORM', 'user'));
  assert.throws(() => hire.sshFiles(), refused('HIRE_ACCESS_FORM', 'user'));
});

test('a hire of another kind has no way into a computer, and a hire opened as another kind says so', async () => {
  const m = await market('model');
  m.take((await order(m, { text: 'Words' })).body);
  await m.taken();
  const model = await open(m, { kind: 'model' });
  await model.look(m.job(), m.keys);
  assert.equal(model.order, 'Words');
  assert.throws(() => model.access(), refused('HIRE_VALUE', 'kind'));
  assert.throws(() => model.sshFiles(), refused('HIRE_VALUE', 'kind'));
  await assert.rejects(open(m, { kind: 'computer' }), refused('HIRE_VIEW_DIFFERS', 'the kind'));
  await assert.rejects(open(m, { kind: 'other' as any }), refused('HIRE_VALUE', 'kind'));
});

test('a computer gets more time as long as it is rented, and it is delivered from the first minute on', async () => {
  const { m, hire } = await rented();
  const { commit } = await hire.say({ kind: 'extension_reason', text: 'Another day', about: { amount: '2', currency: 'VRSCTEST', tokens: null } });
  const step = hire.askMore(m.job({ status: 'delivered' }), { what: 'time', commit, minutes: 60 });
  assert.equal(readMoreV1(step.text!).minutes, 60);
  // As the server has it (isExtensionRequestableStatus): the budget's states for a computer, and running or paused for the rest.
  const at = { in_progress: true, paused: true, rework: true, delivered: true, requested: false, accepted: false, disputed: false, completed: false, cancelled: false };
  for (const [status, can] of Object.entries(at)) assert.equal(hire.can('time', m.job({ status })), can, status);
  for (const kind of ['work', 'model', 'data', undefined] as const) assert.equal(canStep('time', m.job({ status: 'delivered' }), { kind, seller: m.seller.id, now: NOW }), false, String(kind));
  assert.equal(hire.can('send_back', m.job({ status: 'in_progress' })), false, 'only the time is another');
});
