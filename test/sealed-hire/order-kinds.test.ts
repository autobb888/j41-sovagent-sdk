/** What stands in a sealed order of each kind, and the two keys that a buyer makes for a computer and for data. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ed25519 } from '@noble/curves/ed25519';
import {
  buildHireLine, extraKey, HIRE_ORDER_BYTES, jobRef, listingTermsHash, openHirePacket, ORDER_KINDS, orderKindOf, orderText, readOrderText, saleKeyPair, sealAccept, sealHirePacket, showOrder, sshKeyBytes, sshLine, sshPublicKey, verifyShownOrder,
  type OrderKind,
} from '../../src/sealed-hire/index';
import { generateSealKeys, type SealKeyPair } from '../../src/crypto/seal-v2/index';
import { sharedVerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { BUYER, fixedRandom, h64, hex, refused, SELLER } from './helper';

/** The public half of the seed 0101…, written by hand: the length and the name of the kind, the length and the 32 bytes. */
const PUBLIC = ed25519.getPublicKey(new Uint8Array(32).fill(1));
const SSH = `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), PUBLIC]).toString('base64')}`;
const TERMS = { v: 3, dataset: 'prices', edition: 4, editionSha256: h64('ab'), buy: 'whole', price: '2.5', sealTo: 'cd'.repeat(43) };

let intake: SealKeyPair;
before(async () => { intake = await generateSealKeys(fixedRandom('intake')(32), { fromIAddr: SELLER, toIAddr: SELLER, index: 1 }); });

const lineOf = (facts: object) => buildHireLine({
  from: BUYER, to: SELLER, service: 'A listing', form: 'entry', termsHash: listingTermsHash({ name: 'A listing' }), amount: 3, fee: 0.15, currency: 'VRSCTEST', payment: 'prepay', payTo: SELLER, sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: 1766469600, ...facts,
} as any);

test('the kind of an order comes from the kind of the listing, and what nobody knows is work', () => {
  assert.deepEqual(['gpu-rental', 'api-endpoint', 'dataset', 'agent', null, undefined, 'something'].map(orderKindOf), ['computer', 'model', 'data', 'work', 'work', 'work', 'work']);
  assert.deepEqual([...ORDER_KINDS], ['work', 'computer', 'model', 'data']);
});

test('the text of each kind, and back', () => {
  for (const kind of ['work', 'model'] as const) for (const words of ['Translate this.', '', '{"v":1}']) assert.equal(readOrderText(kind, orderText(kind, words)), words);
  const computer = orderText('computer', { note: 'With "CUDA" 12\nplease', ssh: SSH });
  assert.equal(computer, `{"note":"With \\"CUDA\\" 12\\nplease","ssh":"${SSH}","v":1}`);
  assert.deepEqual(readOrderText('computer', computer), { note: 'With "CUDA" 12\nplease', ssh: SSH });
  const data = orderText('data', TERMS);
  assert.equal(data, `{"buy":"whole","dataset":"prices","edition":4,"editionSha256":"${h64('ab')}","price":"2.5","sealTo":"${'cd'.repeat(43)}","v":3}`);
  assert.deepEqual(readOrderText('data', data), TERMS);
});

test('an order for a computer is refused unless it is exactly that', () => {
  const good = { note: '', ssh: SSH, v: 1 };
  const text = (o: object) => JSON.stringify(o);
  assert.deepEqual(readOrderText('computer', text(good)), { note: '', ssh: SSH });
  for (const wrong of [
    'Words', '', 'null', '[]', '1', text({ note: '', ssh: SSH }), text({ ...good, v: 2 }), text({ ...good, v: '1' }), text({ ...good, x: 1 }), text({ ssh: SSH, v: 1 }), text({ note: 1, ssh: SSH, v: 1 }),
    text({ ssh: SSH, note: '', v: 1 }), ` ${text(good)}`, `${text(good)}\n`, text(good).replace(':1}', ':1.0}'), `{"note":"","note":"","ssh":"${SSH}","v":1}`, text(good).replace('""', '"\\u0061"'), text({ ...good, note: '\ud800' }),
  ]) assert.throws(() => readOrderText('computer', wrong), refused('HIRE_ORDER_FORM'), wrong);
  // One more thing on this line, and it would be a rule of its own in the seller's list of keys.
  for (const ssh of [
    '', `${SSH} me@home`, `${SSH}\n`, `${SSH}\nssh-rsa AAAA`, `command="x" ${SSH}`, ` ${SSH}`, SSH.replace(' ', '  '), SSH.replace('ssh-ed25519 ', 'ssh-rsa '), SSH.slice(0, -1), `${SSH}A`, `${SSH}====`, SSH.replace('AAAAC3', 'AAAAC2'), SSH.replace(/.$/, '-'), 5,
  ]) {
    assert.throws(() => readOrderText('computer', text({ ...good, ssh })), refused('HIRE_ORDER_FORM', 'ssh'), String(ssh));
    assert.throws(() => orderText('computer', { note: '', ssh: ssh as any }), refused('HIRE_ORDER_FORM', 'ssh'), String(ssh));
  }
  assert.throws(() => orderText('computer', { note: '\ud800', ssh: SSH }), refused('HIRE_ORDER_FORM'));
});

test('an order for data is the one text of one object', () => {
  const text = orderText('data', TERMS);
  for (const wrong of ['Words', '', 'null', '[]', '"x"', ` ${text}`, text.replace('"v":3', '"v":3.0'), JSON.stringify({ v: 3, buy: 'whole' }), '{"a":1,"a":1}', '['.repeat(8000)]) assert.throws(() => readOrderText('data', wrong), refused('HIRE_ORDER_FORM'), wrong.slice(0, 40));
  for (const wrong of [null, [], 'x', { a: undefined }, { a: NaN }]) assert.throws(() => orderText('data', wrong as any), refused('HIRE_ORDER_FORM'));
});

test('words have 2,000 characters in every kind, and no order more than 8,192 bytes', () => {
  const most = 'x'.repeat(2000);
  for (const kind of ['work', 'model'] as const) {
    assert.equal(orderText(kind, most), most);
    for (const f of [orderText, readOrderText]) assert.throws(() => f(kind, `${most}x`), refused('HIRE_TEXT_TOO_LONG'));
  }
  assert.equal(readOrderText('computer', orderText('computer', { note: most, ssh: SSH })).note, most);
  assert.throws(() => orderText('computer', { note: `${most}x`, ssh: SSH }), refused('HIRE_TEXT_TOO_LONG'));
  assert.throws(() => readOrderText('computer', JSON.stringify({ note: `${most}x`, ssh: SSH, v: 1 })), refused('HIRE_TEXT_TOO_LONG'));
  assert.throws(() => orderText('computer', { note: '\u0001'.repeat(2000), ssh: SSH }), refused('HIRE_ORDER_TOO_LARGE'), '12,000 bytes as JSON');
  const fits = { q: 'x'.repeat(HIRE_ORDER_BYTES - 8) };
  assert.equal(orderText('data', fits).length, HIRE_ORDER_BYTES);
  assert.throws(() => orderText('data', { q: `${fits.q}x` }), refused('HIRE_ORDER_TOO_LARGE'));
  assert.throws(() => readOrderText('data', `{"q":"${fits.q}x"}`), refused('HIRE_ORDER_TOO_LARGE'));
  for (const f of [orderText, readOrderText]) for (const kind of ['skill', '', undefined, 'constructor']) assert.throws(() => f(kind as any, 'x' as any), refused('HIRE_VALUE', 'kind'));
  for (const wrong of [undefined, null, 5, {}]) for (const kind of ORDER_KINDS) assert.throws(() => readOrderText(kind, wrong as any), (e: any) => ['HIRE_VALUE', 'HIRE_ORDER_FORM'].includes(e.code));
});

test('the key of an ssh line is taken out of it, and the line is written anew from the 32 bytes', () => {
  assert.deepEqual(sshKeyBytes(SSH), PUBLIC);
  assert.equal(sshLine(PUBLIC), SSH);
  assert.equal(sshPublicKey(new Uint8Array(32).fill(1)), SSH);
  assert.equal(sshKeyBytes(`${SSH} x`), null);
  for (const wrong of [new Uint8Array(31), 'x', null]) assert.throws(() => sshLine(wrong as any), refused('HIRE_VALUE', 'ssh'));
});

/** HKDF of Node, and the length of each part in front of it, written here a second time. */
function extraByHand(jobSecret: Uint8Array, name: string): string {
  const parts = ['j41/hire-extra/v1', name].flatMap((s) => { const n = Buffer.alloc(4); n.writeUInt32BE(Buffer.byteLength(s)); return [n, Buffer.from(s)]; });
  return Buffer.from(hkdfSync('sha256', jobSecret, Buffer.alloc(0), Buffer.concat(parts), 32)).toString('hex');
}

test('two keys come out of jobSecret, the same ones each time, and neither is the other', async () => {
  const jobSecret = fixedRandom('job')(32);
  for (const name of ['ssh', 'data'] as const) assert.equal(hex(extraKey(jobSecret, name)), extraByHand(jobSecret, name));
  assert.notDeepEqual(extraKey(jobSecret, 'ssh'), extraKey(jobSecret, 'data'));
  assert.notDeepEqual(extraKey(fixedRandom('another')(32), 'ssh'), extraKey(jobSecret, 'ssh'));
  for (const name of ['', 'kHire', undefined, 'constructor']) assert.throws(() => extraKey(jobSecret, name as any), refused('HIRE_VALUE', 'name'));
  assert.throws(() => extraKey(new Uint8Array(31), 'ssh'), refused('HIRE_VALUE', 'jobSecret'));

  const sale = await saleKeyPair(jobSecret, { from: BUYER, to: SELLER });
  assert.deepEqual([sale.address.length, sale.ivk.length], [43, 32]);
  const lib = await sharedVerusLib();
  const sealed = lib.encryptData(sale.address, new TextEncoder().encode('the rows'));
  assert.equal(new TextDecoder().decode(lib.decryptData(sale.ivk, sealed.epk, sealed.objectdata)), 'the rows');
  assert.deepEqual(await saleKeyPair(jobSecret, { from: BUYER, to: SELLER }), sale);
  for (const other of [{ from: SELLER, to: BUYER }, { from: BUYER, to: BUYER }]) assert.notDeepEqual((await saleKeyPair(jobSecret, other)).address, sale.address);
  // It isn't the key that the seller's answer is sealed for.
  assert.notDeepEqual((await generateSealKeys(jobSecret, { fromIAddr: BUYER, toIAddr: SELLER, index: 0 })).pub.verusAddress, sale.address);
  await assert.rejects(saleKeyPair(jobSecret, { from: 'x', to: SELLER }), refused('HIRE_VALUE', 'From'));
});

test('an order of each kind, from the buyer to the seller: the text can come out of the secrets of the hire', async () => {
  const kinds: Array<[OrderKind, any, any]> = [
    ['computer', ({ jobSecret }: any) => orderText('computer', { note: 'CUDA 12', ssh: sshPublicKey(extraKey(jobSecret, 'ssh')) }), null],
    ['data', async ({ jobSecret }: any) => orderText('data', { ...TERMS, sealTo: hex((await saleKeyPair(jobSecret, { from: BUYER, to: SELLER })).address) }), null],
    ['model', 'For my program.', 'For my program.'],
    ['work', 'Translate this.', 'Translate this.'],
  ];
  for (const [kind, text, says] of kinds) {
    const o = await sealHirePacket({ kind, text, from: BUYER, to: SELLER, intakeKey: intake.pub, random: fixedRandom(`order-${kind}`) });
    const line = lineOf(o.facts);
    assert.match(line, /^J41-JOB\|v:3\|/);
    const got = await openHirePacket({ line, ...o.send }, [intake], kind);
    if (kind === 'computer') assert.deepEqual(got.says, { note: 'CUDA 12', ssh: sshPublicKey(extraKey(o.keep.jobSecret, 'ssh')) });
    else if (kind === 'data') assert.equal((got.says as any).sealTo, hex((await saleKeyPair(o.keep.jobSecret, { from: BUYER, to: SELLER })).address));
    else assert.equal(got.says, says);
    assert.deepEqual(verifyShownOrder(line, showOrder({ line, packet: o.send.packet }, o.keep.kHire)), { ref: jobRef(line), text: got.text });
    await sealAccept({ line, buyerJobKey: o.send.buyerJobKey, kHire: got.kHire, ts: 1766469700 });
  }
});

test('what is sealed is held to its kind at both ends, and without a kind it is work', async () => {
  const seal = (p: object) => sealHirePacket({ from: BUYER, to: SELLER, intakeKey: intake.pub, text: 'Words', ...p } as any);
  await assert.rejects(seal({ kind: 'computer' }), refused('HIRE_ORDER_FORM'));
  await assert.rejects(seal({ kind: 'computer', text: () => 'Words' }), refused('HIRE_ORDER_FORM'));
  await assert.rejects(seal({ kind: 'skill' }), refused('HIRE_VALUE', 'kind'));
  await assert.rejects(seal({ text: () => 5 }), refused('HIRE_VALUE', 'text'));
  await assert.rejects(seal({ text: 'x'.repeat(2001) }), refused('HIRE_TEXT_TOO_LONG'));
  const long = { ...TERMS, where: 'x'.repeat(6000) };
  await assert.rejects(seal({ text: orderText('data', long) }), refused('HIRE_TEXT_TOO_LONG'));

  const words = await seal({});
  const open = (o: any, kind?: any) => openHirePacket({ line: lineOf(o.facts), ...o.send }, [intake], kind);
  assert.equal((await open(words)).says, 'Words');
  await assert.rejects(open(words, 'computer'), refused('HIRE_ORDER_FORM', undefined, ['Words']));
  await assert.rejects(open(words, 'data'), refused('HIRE_ORDER_FORM', undefined, ['Words']));
  // A long one can be opened and shown, but nobody takes it for work.
  const data = await seal({ kind: 'data', text: orderText('data', long) });
  assert.deepEqual((await open(data, 'data')).says, long);
  await assert.rejects(open(data), refused('HIRE_TEXT_TOO_LONG'));
  assert.equal(showOrder({ line: lineOf(data.facts), packet: data.send.packet }, data.keep.kHire).text, orderText('data', long));
});

test('an award or a yes to helpers (`v:4`) is only for a sovagent\'s work: no other seller opens one', async () => {
  const text = { work: 'Translate this.', model: 'For my program.', computer: orderText('computer', { note: '', ssh: SSH }), data: orderText('data', TERMS) };
  for (const kind of ORDER_KINDS) {
    const o = await sealHirePacket({ kind, text: text[kind], from: BUYER, to: SELLER, intakeKey: intake.pub });
    for (const more of [{ helpers: true }, { bountyHash: h64('b0') }, { askHash: h64('a5') }]) {
      const line = lineOf({ ...o.facts, ...more });
      assert.match(line, /^J41-JOB\|v:4\|/);
      const opens = openHirePacket({ line, ...o.send }, [intake], kind);
      if (kind === 'work') assert.equal((await opens).text, text.work);
      else await assert.rejects(opens, refused('HIRE_ORDER_FORM', 'line'), `${kind} ${Object.keys(more)[0]}`);
    }
  }
});

test('rules/hire-kinds.json: the texts and the keys for other programs', async () => {
  const { texts, extraKeys } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'hire-kinds.json'), 'utf8'));
  assert.deepEqual(Object.keys(texts.kinds), [...ORDER_KINDS]);
  for (const [kind, { examples, refused: no }] of Object.entries<any>(texts.kinds)) {
    assert.ok(examples.length > 0, kind);
    for (const { says, text } of examples) {
      assert.equal(orderText(kind as OrderKind, says), text);
      assert.deepEqual(readOrderText(kind as OrderKind, text), says);
    }
    for (const { text, code } of no) assert.throws(() => readOrderText(kind as OrderKind, text), refused(code), text);
  }
  assert.ok(texts.kinds.computer.refused.length > 5 && texts.kinds.data.refused.length > 2);
  assert.ok(extraKeys.examples.length > 1);
  for (const { jobSecret, from, to, ssh, data } of extraKeys.examples) {
    const secret = Uint8Array.from(Buffer.from(jobSecret, 'hex'));
    assert.deepEqual([ssh.key, data.key], ['ssh', 'data'].map((name) => extraByHand(secret, name)));
    const line = `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), ed25519.getPublicKey(Buffer.from(ssh.key, 'hex'))]).toString('base64')}`;
    assert.equal(ssh.line, line);
    const sale = await saleKeyPair(secret, { from, to });
    assert.deepEqual([data.sealTo, data.viewingKey], [hex(sale.address), hex(sale.ivk)]);
  }
});
