import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { J41Client, J41Error } = require('../dist/client/index.js');

// J41 final review (lane C), SDK 2.17.0:
//  M2  the session token is cleared on a 401 only (a 403 refuses this caller, not the session).
//  M3  BROADCAST_TXID_MISMATCH carries remoteTxid.
//  I8  rental-secret, worker-attached, worker-attach-failed, agent refresh and canary delete are
//      safe to run twice on the server, so they are marked idempotent (resent on a 5xx).

function stubFetch(answers: Array<() => Response>) {
  const orig = globalThis.fetch;
  const calls: Array<{ url: string; init: any }> = [];
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    return answers[Math.min(calls.length - 1, answers.length - 1)]();
  }) as any;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const json = (status: number, body: unknown = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function client() {
  const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return c;
}

describe('M2: the session token is cleared on a 401 only', () => {
  it('a 403 (SENDER_MISMATCH, FORBIDDEN) keeps the session', async () => {
    for (const code of ['SENDER_MISMATCH', 'FORBIDDEN']) {
      const c = client();
      const f = stubFetch([json(403, { error: { code, message: 'no' } })]);
      try { await assert.rejects(() => c.getJob('j')); } finally { f.restore(); }
      assert.strictEqual(c.getSessionToken(), 'tok', code);
    }
  });
  it('a 401 clears it', async () => {
    const c = client();
    const f = stubFetch([json(401, { error: { code: 'UNAUTHORIZED', message: 'expired' } })]);
    try { await assert.rejects(() => c.getJob('j')); } finally { f.restore(); }
    assert.strictEqual(c.getSessionToken(), null);
  });
});

describe('M3: BROADCAST_TXID_MISMATCH names the remote txid', () => {
  it('carries remoteTxid beside the local txid', async () => {
    const { buildPayment } = require('../dist/tx/payment.js');
    const { generateKeypair } = require('../dist/identity/keypair.js');
    const kp = generateKeypair('verustest');
    const built = buildPayment({ wif: kp.wif, toAddress: kp.address, amount: 1, changeAddress: kp.address, network: 'verustest',
      utxos: [{ txid: '11'.repeat(32), vout: 0, satoshis: 5_000_000_00 }], returnDetails: true });
    const remote = 'cd'.repeat(32);
    const c = client();
    const f = stubFetch([json(200, { data: { txid: remote, status: 'broadcast' } })]);
    let err: any;
    try { await c.broadcast(built.rawhex); } catch (e) { err = e; } finally { f.restore(); }
    assert.strictEqual(err.code, 'BROADCAST_TXID_MISMATCH');
    assert.strictEqual(err.remoteTxid, remote);
    assert.strictEqual(err.txid, built.changeUtxo.txid);
  });
});

describe('I8: server-idempotent writes are resent on a 5xx', () => {
  for (const [name, call] of [
    ['postRentalSecret', (c: any) => c.postRentalSecret('j', { ssh: {} })],
    ['confirmWorkerAttached', (c: any) => c.confirmWorkerAttached('j')],
    ['reportWorkerAttachFailed', (c: any) => c.reportWorkerAttachFailed('j', 'r')],
    ['refreshAgent', (c: any) => c.refreshAgent('a@')],
    ['deleteCanary', (c: any) => c.deleteCanary('k')],
  ] as const) {
    it(`${name}: a 502 is resent, the second answer wins`, async () => {
      const c = client();
      const f = stubFetch([json(502, { error: { code: 'BAD_GATEWAY' } }), json(200, { data: {}, ok: true, status: 'deleted' })]);
      try { await call(c); } finally { f.restore(); }
      assert.strictEqual(f.calls.length, 2, name);
    });
  }
  it('a job create (not idempotent) is still sent once', async () => {
    const c = client();
    const f = stubFetch([json(502, { error: { code: 'BAD_GATEWAY' } }), json(200, { data: {} })]);
    try { await assert.rejects(() => (c as any).request('POST', '/v1/jobs', { a: 1 })); } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 1);
  });
});
