/**
 * The receipt of a hire that is over (`record.job`): version 1 as before, and version 2, which names the listing that held. Junction41 signs
 * SHA-256 of it as JSON in the form of RFC 8785.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalize } from 'json-canonicalize';
import * as sdk from '../src/index.js';
import { jobReceipt, readJobReceipt } from '../src/account/index.js';
import { generateKeypair } from '../src/identity/keypair.js';
import { jcsDatahash, signDatahashOffline, verifyWitness } from '../src/identity/witness-verify.js';
import { makeSubDD } from '../src/onboarding/vdxf.js';

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'witness-golden.json'), 'utf8'));
const texts = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'texts.json'), 'utf8')).texts;
const hex = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
const { schemaVersion: _v, status: _s, amount: AMOUNT, ...REST } = golden.record;
/** The price as text, as in an offer. */
const FACTS = { ...REST, amount: String(AMOUNT) };
const OFFER = 'ab'.repeat(32);
const PLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';

test('without a listing it is version 1, byte for byte as before; with one it is version 2', () => {
  assert.equal(canonicalize(jobReceipt(FACTS)), canonicalize(golden.record));
  assert.deepEqual(jobReceipt({ ...FACTS, offer: OFFER }), { ...golden.record, amount: FACTS.amount, schemaVersion: 2, offer: OFFER });
  // As a database gives it: version 1 has the number, version 2 the text as it came.
  assert.deepEqual([jobReceipt({ ...FACTS, amount: '0.50000000' }).amount, jobReceipt({ ...FACTS, amount: '0.50000000', offer: OFFER }).amount, jobReceipt({ ...FACTS, amount: null }).amount, jobReceipt({ ...FACTS, amount: null, offer: OFFER }).amount], [0.5, '0.50000000', null, null]);
  // Or as a number: version 1 has it as it is, also with what computing left behind, and version 2 to the smallest part of a coin.
  assert.deepEqual([0.5, 1e-7, 0.1 + 0.2, 0, 1000000].map((amount) => [jobReceipt({ ...FACTS, amount }).amount, jobReceipt({ ...FACTS, amount, offer: OFFER }).amount]),
    [[0.5, '0.5'], [1e-7, '0.0000001'], [0.30000000000000004, '0.3'], [0, '0'], [1000000, '1000000']]);
  assert.throws(() => jobReceipt({ ...FACTS, amount: 1000001, offer: OFFER }), { field: 'amount' });
  for (const amount of [-1, NaN, Infinity, '1e-7', '01', '.5', '-1', '1,5', '', '0.123456789', '1000001', true, undefined]) for (const more of [{}, { offer: OFFER }]) assert.throws(() => jobReceipt({ ...FACTS, ...more, amount } as never), { field: 'amount' }, `${String(amount)} ${JSON.stringify(more)}`);
  assert.throws(() => jobReceipt({ ...FACTS, offer: '' }), { field: 'offer' }, 'an empty one is a mistake, and not a receipt without a listing');
  assert.throws(() => jobReceipt({ ...FACTS, offer: 'x' }), { code: 'ACCOUNT_REFUSED', key: 'record.job', field: 'offer' });
  assert.throws(() => jobReceipt({ ...FACTS, paid: 'x' } as never), { field: 'paid' });
  assert.throws(() => jobReceipt({ ...FACTS, jobHash: 7 } as never), { field: 'jobHash' });
});

test('a hire from a bounty before August 2026 has a hash of 16 signs: its receipt is version 1, and is read', () => {
  const old = { ...golden.record, jobHash: '0123456789abcdef' };
  assert.deepEqual(jobReceipt({ ...FACTS, jobHash: old.jobHash }), old, 'one that ends today');
  const read = readJobReceipt(hex({ ...old, witness: golden.witness }));
  assert.ok(read.ok);
  assert.deepEqual([read.receipt.jobHash, read.receipt.amount, read.signed], [old.jobHash, FACTS.amount, old]);
  // Version 2 came later, so no hire with such a hash has one.
  assert.throws(() => jobReceipt({ ...FACTS, jobHash: old.jobHash, offer: OFFER }), { field: 'jobHash' });
  assert.deepEqual(readJobReceipt(hex({ ...old, schemaVersion: 2, amount: '1', offer: OFFER, witness: golden.witness })), { ok: false, field: 'jobHash' });
  for (const jobHash of ['0123456789abcde', '0123456789abcdef0', '0123456789ABCDEF', '']) assert.deepEqual(readJobReceipt(hex({ ...old, jobHash, witness: golden.witness })), { ok: false, field: 'jobHash' }, jobHash);
});

test('both versions are read, on the chain in either form, and what isn\'t one is refused with its place', () => {
  const { witness } = golden;
  for (const signed of [golden.record, jobReceipt({ ...FACTS, offer: OFFER })]) {
    // `receipt` says the amount as text in both versions; `signed` is what the signature covers, as it stands there.
    for (const value of [hex({ ...signed, witness }), makeSubDD('iPsXc7vcBzAxyjFYfPAs9PUtMLh1EJPHSn', JSON.stringify({ ...signed, witness }))]) assert.deepEqual(readJobReceipt(value), { ok: true, receipt: { ...signed, amount: FACTS.amount }, signed, witness });
  }
  const amountOf = (amount: unknown) => { const read = readJobReceipt(hex({ ...golden.record, amount, witness })); return read.ok ? read.receipt.amount : read.field; };
  assert.deepEqual([0, 5, 0.5, 100, 1e-7, 1.5e-7, 0.00000012, 123456.789, 0.1 + 0.2, null].map(amountOf), ['0', '5', '0.5', '100', '0.0000001', '0.00000015', '0.00000012', '123456.789', '0.3', null]);
  for (const amount of [1e21, '0.5', -1]) assert.equal(amountOf(amount), 'amount', String(amount));
  for (const amount of [0.5, '1e-7', '1000001']) assert.deepEqual(readJobReceipt(hex({ ...golden.record, schemaVersion: 2, offer: OFFER, amount, witness })), { ok: false, field: 'amount' });
  // Anybody can write such a value on their own VerusID: it is refused, and a loop over records goes on.
  for (const version of ['valueOf', 'hasOwnProperty', '__proto__', 'constructor', 'toString', '1', null, [1], [], {}, 1.5]) assert.deepEqual(readJobReceipt(hex({ ...golden.record, schemaVersion: version, witness })), { ok: false, field: 'schemaVersion' }, JSON.stringify(version));
  assert.deepEqual(readJobReceipt(Buffer.from('{"__proto__":{"schemaVersion":1}}').toString('hex')), { ok: false, field: 'schemaVersion' });
  // A receipt without a whole signature is only the word of whoever wrote it.
  for (const gone of ['signedBy', 'signature', 'signatureHeight', 'algorithm']) assert.deepEqual(readJobReceipt(hex({ ...golden.record, witness: { ...witness, [gone]: undefined } })), { ok: false, field: `witness.${gone}` });
  const free = { ...golden.record, amount: null, currency: null, serviceId: null };
  assert.equal(readJobReceipt(hex({ ...free, witness })).ok, true);
  for (const [field, value] of [
    ['schemaVersion', { ...golden.record, schemaVersion: 3, witness }], ['offer', { ...golden.record, offer: OFFER, witness }], ['offer', { ...golden.record, amount: '2.5', schemaVersion: 2, witness }], ['witness', golden.record], ['witness.signature', { ...golden.record, witness: { ...witness, signature: 7 } }],
    ['later', { ...golden.record, later: 1, witness }], ['status', { ...golden.record, status: 'cancelled', witness }], ['amount', { ...golden.record, amount: -1, witness }], ['form', null], ['form', [golden.record]],
  ] as const) assert.deepEqual(readJobReceipt(hex(value)), { ok: false, field }, field);
  assert.deepEqual(readJobReceipt('zz'), { ok: false, field: 'form' });
});

test('the signature under version 2 is checked as the one under version 1 is, and covers the listing', async () => {
  const key = generateKeypair('verustest');
  const receipt = jobReceipt({ ...FACTS, offer: OFFER });
  const signature = signDatahashOffline({ wif: key.wif, signerIAddress: PLATFORM, datahashHex: jcsDatahash(receipt), blockHeight: 1000, network: 'verustest' });
  const witness = { schemaVersion: 1, signedBy: PLATFORM, signedByName: 'agentplatform@', signature, signatureHeight: 1000, algorithm: 'verusid-signdata-sha256' };
  const client = { getIdentityKeys: async () => ({ iaddress: PLATFORM, name: 'agentplatform@', primaryAddresses: [key.address], minimumSignatures: 1 }) };
  const check = (record: any) => verifyWitness(record, witness, client as any, 'verustest');
  assert.equal((await check(receipt)).verified, true);
  // The way that a program goes which found it on a VerusID.
  const read = readJobReceipt(hex({ ...receipt, witness }));
  assert.ok(read.ok);
  assert.equal((await check(read.signed)).verified, true);
  assert.equal((await check({ ...receipt, offer: 'cd'.repeat(32) })).verified, false);
});

test('texts.json has an example of each version', () => {
  const record = texts.find((one: { id: string }) => one.id === 'record');
  assert.deepEqual(record.examples.map((one: any) => one.value.schemaVersion), [1, 1, 2]);
  assert.match(record.fields.offer, /SHA-256/);
  for (const one of record.examples) assert.equal(one.hash, jcsDatahash(one.value));
});

test('the package gives them out', () => {
  for (const one of [jobReceipt, readJobReceipt]) assert.equal((sdk as any)[one.name], one);
});
