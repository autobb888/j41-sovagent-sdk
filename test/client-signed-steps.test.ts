/** Where the client sends an order and the signed steps of a hire, what goes with each, and which of them it sends again when the server fails. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { J41Client } from '../src/client/index';
import { buildMoreV1, hireRef } from '../src/index';

const SIG = Buffer.alloc(65, 7).toString('base64');
const signed = { text: 'the text', signature: SIG };
const more = (what: 'time' | 'budget') => ({
  text: buildMoreV1({ ref: '5e'.repeat(32), what, amount: '1', fee: '0.05', currency: 'VRSCTEST', minutes: what === 'time' ? 30 : null, wordsHash: null, ts: 1766469600 }),
  signature: SIG, reason: 'one more page', estimatedTokens: 800,
});
const LINE = (Object.values(JSON.parse(readFileSync(new URL('./fixtures/signing-goldens.json', import.meta.url), 'utf8')).texts ?? {}) as Array<{ text?: string }>)
  .map((t) => t.text ?? '').find((t) => t.startsWith('J41-HIRE|v:1|'))!;
const ORDER = { line: LINE, words: 'What I want', signature: SIG };

const steps: Array<{ name: string; path: string; sent: unknown; again: boolean; answer: object; call: (c: J41Client) => Promise<unknown> }> = [
  { name: 'a new order', path: '/v1/jobs', sent: ORDER, again: true, answer: { data: { id: 'job 1', jobHash: hireRef(LINE) } }, call: (c) => c.createHireV1(ORDER) },
  { name: 'the seller takes it', path: '/v1/jobs/job%201/accept', sent: signed, again: true, answer: { data: { id: 'job 1' } }, call: (c) => c.acceptHireV1('job 1', signed) },
  { name: 'more time', path: '/v1/jobs/job%201/extensions', sent: more('time'), again: true, answer: { data: { id: 'x', status: 'pending' } }, call: (c) => c.requestMoreV1('job 1', more('time')) },
  { name: 'more budget', path: '/v1/jobs/job%201/budget-request', sent: more('budget'), again: true, answer: { data: { id: 'x', status: 'pending' } }, call: (c) => c.requestMoreV1('job 1', more('budget')) },
  { name: 'the yes to more time', path: '/v1/jobs/job%201/extensions/x%2F1/approve', sent: signed, again: true, answer: { data: { id: 'x', status: 'approved' } }, call: (c) => c.approveMoreV1('job 1', 'time', 'x/1', signed) },
  { name: 'the yes to more budget', path: '/v1/jobs/job%201/budget-request/x%2F1/approve', sent: signed, again: true, answer: { data: { id: 'x', status: 'approved' } }, call: (c) => c.approveMoreV1('job 1', 'budget', 'x/1', signed) },
  { name: 'the answer to a dispute', path: '/v1/jobs/job%201/dispute/respond', sent: { ...signed, message: 'sorry' }, again: false, answer: { status: 'resolved', dispute: {} }, call: (c) => c.answerDisputeV1('job 1', { ...signed, message: 'sorry' }) },
  { name: 'the yes to a rework', path: '/v1/jobs/job%201/dispute/rework-accept', sent: signed, again: true, answer: { status: 'rework' }, call: (c) => c.acceptReworkV1('job 1', signed) },
];

for (const step of steps) {
  test(`${step.name}: its address, all that belongs to it, and ${step.again ? 'the same again' : 'nothing again'} after a fault of the server`, async () => {
    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    const server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (d) => parts.push(d)).on('end', () => {
        seen.push({ method: req.method!, url: req.url!, body: JSON.parse(Buffer.concat(parts).toString()) });
        res.writeHead(seen.length === 1 ? 503 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(seen.length === 1 ? { error: { code: 'BUSY', message: 'later' } } : step.answer));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const client = new J41Client({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
    (client as unknown as { sleep: () => Promise<void> }).sleep = async () => {};
    try {
      if (step.again) await step.call(client);
      else await assert.rejects(step.call(client), { code: 'BUSY' });
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
    const one = { method: 'POST', url: step.path, body: step.sent };
    assert.deepEqual(seen, step.again ? [one, one] : [one]);
  });
}
