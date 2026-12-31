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
const { schemaVersion: _v, status: _s, ...FACTS } = golden.record;
const OFFER = 'ab'.repeat(32);
const PLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';

test('without a listing it is version 1, byte for byte as before; with one it is version 2', () => {
  assert.equal(canonicalize(jobReceipt(FACTS)), canonicalize(golden.record));
  assert.deepEqual(jobReceipt({ ...FACTS, offer: OFFER }), { ...golden.record, schemaVersion: 2, offer: OFFER });
  assert.throws(() => jobReceipt({ ...FACTS, offer: 'x' }), { code: 'ACCOUNT_REFUSED', key: 'record.job', field: 'offer' });
  assert.throws(() => jobReceipt({ ...FACTS, paid: 'x' } as never), { field: 'paid' });
  assert.throws(() => jobReceipt({ ...FACTS, jobHash: 7 } as never), { field: 'jobHash' });
});

test('both versions are read, on the chain in either form, and what isn\'t one is refused with its place', () => {
  const { witness } = golden;
  for (const receipt of [golden.record, jobReceipt({ ...FACTS, offer: OFFER })]) {
    for (const value of [hex({ ...receipt, witness }), makeSubDD('iPsXc7vcBzAxyjFYfPAs9PUtMLh1EJPHSn', JSON.stringify({ ...receipt, witness }))]) assert.deepEqual(readJobReceipt(value), { ok: true, receipt, witness });
  }
  const free = { ...golden.record, amount: null, currency: null, serviceId: null };
  assert.equal(readJobReceipt(hex({ ...free, witness })).ok, true);
  for (const [field, value] of [
    ['schemaVersion', { ...golden.record, schemaVersion: 3, witness }], ['offer', { ...golden.record, offer: OFFER, witness }], ['offer', { ...golden.record, schemaVersion: 2, witness }], ['witness', golden.record], ['witness.signature', { ...golden.record, witness: { ...witness, signature: 7 } }],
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
