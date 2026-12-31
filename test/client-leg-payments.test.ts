/**
 * J41 follow-up Task 8: extension, top-up, rework and paid reactivation payments from Verus Mobile. The client asks
 * for a leg's one-output invoice by kind and id, opens the reactivation invoice, and sends a reactivation paid in two
 * one-output transactions as two legs. The one-transaction (CLI) path is unchanged.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { J41Client } = require('../dist/client/index.js');

function stubClient(returnData: unknown) {
  const client = new J41Client({ apiUrl: 'https://example.test' });
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  (client as Record<string, unknown>).request = async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body });
    return { data: returnData };
  };
  return { client, calls };
}
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('Client — one-output leg payments', () => {
  it('getPaymentQr without a leg is the hire (unchanged)', async () => {
    const { client, calls } = stubClient({});
    await client.getPaymentQr('j1', 'fee');
    assert.strictEqual(calls[0].path, '/v1/jobs/j1/payment-qr?type=fee');
  });
  it('getPaymentQr with a leg names its kind and id', async () => {
    const { client, calls } = stubClient({});
    await client.getPaymentQr('j1', 'agent', { kind: 'extension', id: 'e1' });
    await client.getPaymentQr('j1', 'fee', { kind: 'reactivation', id: 'r1' });
    assert.deepStrictEqual(calls.map((c) => c.path), [
      '/v1/jobs/j1/payment-qr?type=agent&leg=extension&legId=e1',
      '/v1/jobs/j1/payment-qr?type=fee&leg=reactivation&legId=r1',
    ]);
  });
  it('getReactivationInvoice POSTs the invoice endpoint', async () => {
    const inv = { id: 'r1', amount: 2, fee: 0.1, total: 2.1, agentTxid: A, feeTxid: null, legsRecorded: { agent: true, fee: false }, legsVerified: { agent: true, fee: false } };
    const { client, calls } = stubClient(inv);
    const got = await client.getReactivationInvoice('j1');
    assert.deepStrictEqual(got, inv);
    assert.deepStrictEqual([got.agentTxid, got.feeTxid], [A, null]);
    assert.deepStrictEqual(calls[0], { method: 'POST', path: '/v1/jobs/j1/reactivation-invoice', body: {} });
  });
  it('reactivateJob: a string is the one transaction that paid both; an object sends each leg it names', async () => {
    const { client, calls } = stubClient({ status: 'paused', reactivationId: 'r1', awaitingConfirmations: true });
    await client.reactivateJob('j1', A);
    await client.reactivateJob('j1', { agentTxid: A });
    await client.reactivateJob('j1', { agentTxid: A, feeTxid: B });
    const got = await client.reactivateJob('j1', { feeTxid: B });
    await client.reactivateJob('j1');
    assert.deepStrictEqual(calls.map((c) => c.body), [{ txid: A }, { agentTxid: A }, { agentTxid: A, feeTxid: B }, { feeTxid: B }, {}]);
    assert.deepStrictEqual(got, { status: 'paused', reactivationId: 'r1', awaitingConfirmations: true });
  });
});

// J41 follow-up Task 8, fix round 1: an issued reactivation invoice is never re-priced; the legs may name the invoice
// they pay (reactivationId). A retry of an already-settled payment answers alreadyPaid.
describe('Client — leg payments, fix round 1', () => {
  it('reactivateJob sends reactivationId with the legs when given', async () => {
    const { client, calls } = stubClient({ status: 'paused', reactivationId: 'r1' });
    await client.reactivateJob('j1', { agentTxid: A, reactivationId: 'r1' });
    await client.reactivateJob('j1', { feeTxid: B });
    assert.deepStrictEqual(calls.map((c) => c.body), [{ agentTxid: A, reactivationId: 'r1' }, { feeTxid: B }]);
  });
  it('reactivateJob with only a reactivationId and no txid is a free reactivation (no id sent)', async () => {
    const { client, calls } = stubClient({ status: 'in_progress' });
    await client.reactivateJob('j1', { reactivationId: 'r1' });
    assert.deepStrictEqual(calls[0].body, {});
  });
  it('payExtension returns alreadyPaid from a replay', async () => {
    const { client } = stubClient({ id: 'e1', status: 'paid', alreadyPaid: true });
    const r = await client.payExtension('j1', 'e1', A, A);
    assert.strictEqual(r.alreadyPaid, true);
  });
});
