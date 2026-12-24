/**
 * The steps that a readable and a sealed hire share: the answer to a dispute, the yes to a rework, the dispute taken back. In a sealed
 * hire the signed text has the whole number of the hire, and nothing goes along that Junction41 could read. In a readable one every
 * byte is as before.
 *
 * test/fixtures/dispute-step-texts.json has both forms as text and signature, for whoever checks them somewhere else. Junction41 builds
 * the same texts in src/api/routes/jobs.ts (generateDisputeRespondMessage, generateReworkAcceptMessage), and takes the short ones for
 * readable hires only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { J41Agent } from '../../src/agent';
import { J41Client } from '../../src/client';
import { signMessage } from '../../src/identity/signer';
import * as signing from '../../src/signing/messages';
import { goldenWif } from '../helpers/signing-goldens';

const vectors = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'dispute-step-texts.json'), 'utf8')).texts as Array<{ builder: string; args: any[]; text: string; signature: string }>;
const HIRE = 'a1b2c3d4e5f600112233445566778899a1b2c3d4e5f600112233445566778899';
const TS = 1765650000;

test('both forms of each text, byte for byte', () => {
  for (const v of vectors) {
    assert.equal((signing as any)[v.builder](...v.args), v.text, v.builder);
    assert.equal(signMessage(goldenWif(), v.text, 'verustest'), v.signature, v.builder);
  }
  assert.deepEqual(vectors.map((v) => v.text), [
    'J41-DISPUTE-RESPOND|Job:a1b2c3d4e5f60011|Action:rework|Ts:1765650000',
    `J41-DISPUTE-RESPOND|Job:${HIRE}|Action:rework|Ts:1765650000`,
    `J41-DISPUTE-RESPOND|Job:${HIRE}|Action:refund|Ts:1765650000`,
    `J41-DISPUTE-RESPOND|Job:${HIRE}|Action:rejected|Ts:1765650000`,
    'J41-REWORK-ACCEPT|Job:a1b2c3d4e5f60011|Ts:1765650000',
    `J41-REWORK-ACCEPT|Job:${HIRE}|Ts:1765650000`,
    `J41-DISPUTE-WITHDRAW|Job:${HIRE}|Ts:1765650000`,
  ]);
});

/** An agent with the golden key at a Junction41 that has this one hire. `sent` is what goes to it, as JSON. */
function agentAt(job: Record<string, unknown>) {
  const agent = new J41Agent({ apiUrl: 'https://j41.invalid', wif: goldenWif(), iAddress: 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg', network: 'verustest' } as any);
  const sent: Array<{ to: string; body: any }> = [];
  (agent.client as any).request = async (method: string, path: string, body: unknown) => {
    if (method === 'GET') return { data: { id: 'job-1', jobHash: HIRE, ...job } };
    sent.push({ to: path.slice('/v1/jobs/job-1/'.length), body: JSON.parse(JSON.stringify(body)) });
    return { data: {} };
  };
  return { agent, sent };
}
async function at<T>(seconds: number, fn: () => Promise<T>): Promise<T> {
  const { now } = Date;
  Date.now = () => seconds * 1000;
  try { return await fn(); } finally { Date.now = now; }
}
const signatureOf = (text: string) => vectors.find((v) => v.text === text)!.signature;

for (const [kind, job, number] of [['readable', {}, HIRE.slice(0, 16)], ['sealed', { sealed: { at: 1 } }, HIRE]] as const) {
  test(`an agent signs the form of a ${kind} hire`, async () => {
    const { agent, sent } = agentAt(job);
    const words = kind === 'readable' ? { message: 'again' } : {};
    await at(TS, async () => {
      await agent.respondToDispute('job-1', { action: 'rework', reworkCost: 0, ...words });
      await agent.acceptRework('job-1');
      await agent.withdrawDispute('job-1');
    });
    assert.deepEqual(sent, [
      { to: 'dispute/respond', body: { action: 'rework', reworkCost: 0, ...words, timestamp: TS, signature: signatureOf(`J41-DISPUTE-RESPOND|Job:${number}|Action:rework|Ts:${TS}`) } },
      { to: 'dispute/rework-accept', body: { timestamp: TS, signature: signatureOf(`J41-REWORK-ACCEPT|Job:${number}|Ts:${TS}`) } },
      { to: 'dispute/withdraw', body: { timestamp: TS, signature: signatureOf(`J41-DISPUTE-WITHDRAW|Job:${HIRE}|Ts:${TS}`) } },
    ]);
  });
}

test('words beside the answer to a dispute in a sealed hire are never sent', async () => {
  const { agent, sent } = agentAt({ sealed: { at: 1 } });
  await assert.rejects(agent.respondToDispute('job-1', { action: 'refund', refundPercent: 100, message: 'the words' }), (e: any) => {
    assert.equal(e.code, 'SEALED_HIRE_REQUIRED');
    assert.ok(!e.message.includes('the words'));
    return true;
  });
  assert.deepEqual(sent, []);
});

test('sent back, cancelled and taken back without words', async () => {
  const client = new J41Client({ apiUrl: 'https://j41.invalid' });
  const sent: string[] = [];
  (client as any).request = async (method: string, path: string, body: unknown) => { sent.push(`${method} ${path} ${JSON.stringify(body)}`); return { data: {} }; };
  await client.rejectDelivery('job-1');
  await client.rejectDelivery('job-1', 'not what I asked for'); // a readable hire, as before
  await client.cancelJob('job-1');
  await (client.cancelJob as any)('job-1', 'the words');
  await client.withdrawDispute('job-1', { timestamp: TS, signature: 'sig', reason: 'the words' } as any);
  assert.deepEqual(sent, [
    'POST /v1/jobs/job-1/reject-delivery {}',
    'POST /v1/jobs/job-1/reject-delivery {"reason":"not what I asked for"}',
    'POST /v1/jobs/job-1/cancel {}',
    'POST /v1/jobs/job-1/cancel {}',
    `POST /v1/jobs/job-1/dispute/withdraw {"timestamp":${TS},"signature":"sig"}`,
  ]);
});
