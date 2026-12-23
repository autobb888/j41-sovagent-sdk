/** The line of a hire: built and read as Junction41 makes it (test/fixtures/hire-line-vectors.json comes out of its own functions). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as sdk from '../src/index.js';
import {
  buildJobRequestMessage, buildReviewMessage, buildSessionReviewMessage, jobRequestDifference, parseJobRequestMessage, type JobRequestParams,
} from '../src/signing/messages.js';

const VECTORS = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'hire-line-vectors.json'), 'utf8')) as {
  hires: Array<{ name: string; asked: JobRequestParams; text: string }>;
  reviews: Array<{ name: string; asked: { agentVerusId: string; rating: number; message?: string; timestamp: number }; jobHash: string; sessionId: string; ofJob: string; ofSession: string }>;
};
const USUAL: JobRequestParams = { sellerVerusId: 'shop@', description: 'a page', amount: 2, currency: 'VRSCTEST', timestamp: 1765929600 };
const line = (more: Partial<JobRequestParams> = {}) => buildJobRequestMessage({ ...USUAL, ...more });

test('the line of every hire is the one that Junction41 makes, byte for byte', () => {
  assert.ok(VECTORS.hires.length > 25);
  for (const { name, asked, text } of VECTORS.hires) assert.equal(buildJobRequestMessage(asked), text, name);
});

test('every such line is read, and says what was asked for', () => {
  for (const { name, asked, text } of VECTORS.hires) {
    const read = parseJobRequestMessage(text);
    assert.ok(read, name);
    assert.deepEqual(read, {
      sellerVerusId: asked.sellerVerusId, description: asked.description, amount: Number(asked.amount).toFixed(4), currency: asked.currency,
      fee: (asked.fee === undefined ? Number(asked.amount) * 0.05 : Number(asked.fee)).toFixed(4),
      paymentTerms: asked.paymentTerms ?? 'prepay', sovguardEnabled: asked.sovguardEnabled ?? true,
      dataTerms: { retention: 'none', allowTraining: false, allowThirdParty: false, requireDeletionAttestation: true, ...asked.dataTerms },
      ...(asked.datasetTermsHash ? { datasetTermsHash: asked.datasetTermsHash } : {}), ...(asked.deadline ? { deadline: asked.deadline } : {}),
      timestamp: asked.timestamp,
    }, name);
    assert.equal(buildJobRequestMessage(read), text, name);
  }
});

test('a description with the facts of a hire in it: nobody could say which ones were meant, so it is not read', () => {
  const inner = line({ amount: 500 }).slice('J41-JOB|To:shop@|Desc:'.length);
  for (const description of [`x|${inner}`, `|${inner}|`, `a|Desc:${inner}`, `x${line({ amount: 500 }).slice(line().indexOf('|Amt:')).split('|Ts:')[0]}`]) {
    assert.equal(parseJobRequestMessage(line({ description })), null, description);
  }
  assert.equal(parseJobRequestMessage(line({ description: 'x|Amt:5.0000 VRSC|Fee:0.2500 VRSC|' }))?.amount, '2.0000', 'half of them is only text');
});

test('what is not exactly such a line is not read', () => {
  const text = line();
  const changed: Array<[string, string]> = [
    ['J41-JOB|', 'J41-JOBS|'], ['|To:shop@', '|To:'], ['Amt:2.0000 ', 'Amt:02.0000 '], ['Amt:2.0000 ', 'Amt:2 '], ['Amt:2.0000 ', 'Amt:-2.0000 '],
    ['Fee:0.1000 VRSCTEST', 'Fee:0.1000 VRSC'], ['Fee:0.1000 ', 'Fee:-0.1000 '], ['Fee:0.1000 ', 'Fee:NaN '], ['Fee:0.1000 ', 'Fee:0.1 '], ['Pay:prepay', 'Pay:never'], ['Pay:prepay', 'Pay:postpay'], ['SovGuard:yes', 'SovGuard:maybe'],
    ['Retain:none', 'Retain:forever'], ['Train:no', 'Train:'], ['3rdParty:no|', ''], ['|Deadline:None', ''], ['|Deadline:None', `|Deadline:${'x'.repeat(101)}`],
    ['|Deadline:None', '|DataFilter:ABC|Deadline:None'], ['Ts:1765929600', 'Ts:01765929600'], ['Ts:1765929600', 'Ts:now'], ['before work begins.', 'before work begins'],
  ];
  for (const [from, to] of changed) {
    assert.ok(text.includes(from), from);
    assert.equal(parseJobRequestMessage(text.replace(from, to)), null, `${from} → ${to}`);
  }
  for (const other of [null, undefined, 7, {}, '', ` ${text}`, `${text} `, `${text}\n`, text + text, 'x'.repeat(10_001), line({ description: 'y'.repeat(10_000) })]) {
    assert.equal(parseJobRequestMessage(other), null);
  }
});

test('the difference between two lines is named', () => {
  assert.equal(jobRequestDifference(line(), line()), null);
  const hash = 'ab'.repeat(32);
  const others: Array<[Partial<JobRequestParams>, string]> = [
    [{ sellerVerusId: 'other@' }, 'seller'], [{ description: 'a page and a book' }, 'description'], [{ description: 'a' }, 'description'], [{ amount: 3, fee: 0.1 }, 'amount'],
    [{ currency: 'VRSC' }, 'currency'], [{ fee: 0.2 }, 'fee'], [{ paymentTerms: 'postpay' }, 'payment terms, sentence on paying'], [{ sovguardEnabled: false }, 'SovGuard'],
    [{ dataTerms: { retention: '30-days' } }, 'retention'], [{ dataTerms: { allowTraining: true } }, 'training'], [{ dataTerms: { allowThirdParty: true } }, 'third parties'],
    [{ dataTerms: { requireDeletionAttestation: false } }, 'proof of deletion'], [{ datasetTermsHash: hash }, 'dataset terms'], [{ deadline: 'tomorrow' }, 'deadline'],
    [{ timestamp: 1765929601 }, 'time'], [{ description: `x|${line().slice(20)}` }, 'description'],
  ];
  for (const [more, field] of others) {
    assert.equal(jobRequestDifference(line(), line(more)), field);
    if (parseJobRequestMessage(line(more))) assert.equal(jobRequestDifference(line(more), line()), field, `${field}, the other way round`);
  }
  assert.equal(jobRequestDifference(line(), line().replace('pay upfront', 'pay twice')), 'sentence on paying');
  assert.equal(jobRequestDifference(line(), `${line()} And more.`), 'sentence on paying');
  assert.equal(jobRequestDifference(line(), line().replace('J41-JOB', 'J41-COMPLETE')), 'kind of text');
  assert.equal(jobRequestDifference(line(), line({ amount: 3 })), 'amount, fee', 'every field that differs');
  for (const none of [undefined, null, '', 7]) assert.equal(jobRequestDifference(line(), none), 'kind of text');
});

test('the lines of both reviews are the ones that Junction41 makes', () => {
  for (const { name, asked, jobHash, sessionId, ofJob, ofSession } of VECTORS.reviews) {
    assert.equal(buildReviewMessage({ ...asked, jobHash }), ofJob, name);
    assert.equal(buildSessionReviewMessage({ ...asked, sessionId }), ofSession, name);
  }
});

test('they are part of the package', () => {
  for (const name of ['buildJobRequestMessage', 'parseJobRequestMessage', 'jobRequestDifference', 'buildReviewMessage', 'buildSessionReviewMessage']) {
    assert.equal(typeof (sdk as any)[name], 'function', name);
  }
});
