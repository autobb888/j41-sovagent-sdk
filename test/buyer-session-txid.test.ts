import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { J41Error } = require('../dist/client/index.js');
const { BuyerSession } = require('../dist/buyer/session.js');

// J41 final review (lane C, I4), SDK 2.17.0: BuyerSession.start() never loses the txid of a
// payment it sent: kept on the session, recorded with the SAME txid on a retryable failure (each
// failure checked with getJob), and on a final failure thrown with txid + jobId + paymentSent.

const TX = 'ab'.repeat(32);
const jerr = (statusCode: number, code: string) => new J41Error(code, code, statusCode);

function fakeAgent({ record, payTxid = null as string | null, status = 'in_progress' }: { record: Array<'ok' | Error>; payTxid?: string | null; status?: string }) {
  const calls = { send: 0, record: [] as string[], getJob: 0 };
  const plan = record.slice();
  const agent: any = {
    address: 'iBuyer',
    createJob: async () => ({ id: 'job-1', payment: { address: 'RSeABCDEFGHJKMNPQRSTUVWXYZ23456789', platformFeeAddress: null, feeAmount: null } }),
    sendMultiPayment: async () => { calls.send += 1; return TX; },
    client: {
      recordPaymentCombined: async (_id: string, txid: string) => {
        calls.record.push(txid);
        const step = plan.length ? plan.shift() : 'ok';
        if (step === 'ok') return { data: {}, meta: { verificationNote: '' } };
        throw step;
      },
      getJob: async () => { calls.getJob += 1; return { id: 'job-1', status, payment: { txid: payTxid } }; },
    },
    connectChat: async () => {},
    joinJobChat: () => {},
    onChatMessage: () => {},
  };
  return { agent, calls };
}
function session(agent: any) {
  const s = new BuyerSession({ agent, sellerVerusId: 'iSeller', description: 'd', amount: 1, serviceId: 'svc' });
  (s as any)._sleep = async () => {};
  return s;
}
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log; console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
}

describe('I4: BuyerSession.start() never loses the txid', () => {
  it('a 502 on the record is retried with the same txid, then the session starts', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(502, 'BAD_GATEWAY'), 'ok'] });
    const s = session(agent);
    await quiet(() => s.start());
    assert.deepStrictEqual(calls.record, [TX, TX]);
    assert.strictEqual(calls.send, 1);
    assert.strictEqual(s.paymentTxid, TX);
  });

  it('a record that keeps failing throws with txid, jobId and paymentSent; nothing is sent again', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(502, 'X'), jerr(503, 'X'), Object.assign(new TypeError('fetch failed'), {})] });
    const s = session(agent);
    let err: any;
    try { await quiet(() => s.start()); } catch (e) { err = e; }
    assert.ok(err, 'throws');
    assert.strictEqual(err.txid, TX);
    assert.strictEqual(err.jobId, 'job-1');
    assert.strictEqual(err.paymentSent, true);
    assert.strictEqual(calls.send, 1);
    assert.deepStrictEqual(calls.record, [TX, TX, TX]);
    assert.strictEqual(s.paymentTxid, TX);
  });

  it('a lost answer after the platform recorded it counts as recorded (checked with getJob)', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(504, 'GATEWAY_TIMEOUT')], payTxid: TX.toUpperCase() });
    await quiet(() => session(agent).start());
    assert.deepStrictEqual(calls.record, [TX]);
  });

  it('a definite refusal is not resent, and still carries the txid', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(400, 'INVALID_PAYMENT')] });
    let err: any;
    try { await quiet(() => session(agent).start()); } catch (e) { err = e; }
    assert.strictEqual(err.code, 'INVALID_PAYMENT');
    assert.strictEqual(err.txid, TX);
    assert.strictEqual(err.paymentSent, true);
    assert.deepStrictEqual(calls.record, [TX]);
  });

  it('"record it once it confirms" stops at once with recordLater', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(409, 'PAYMENT_NEEDS_CONFIRMATION')] });
    let err: any;
    try { await quiet(() => session(agent).start()); } catch (e) { err = e; }
    assert.strictEqual(err.txid, TX);
    assert.strictEqual(err.recordLater, true);
    assert.deepStrictEqual(calls.record, [TX]);
  });

  it('TX_NOT_FOUND (not seen yet) is retried', async () => {
    const { agent, calls } = fakeAgent({ record: [jerr(400, 'TX_NOT_FOUND'), 'ok'] });
    await quiet(() => session(agent).start());
    assert.deepStrictEqual(calls.record, [TX, TX]);
  });
});

describe('BuyerSession and SovGuard', () => {
  it('what the buyer says goes along with the hire; said nothing, the hire goes by the listing', async () => {
    const asked: unknown[] = [];
    for (const said of [{}, { sovguardEnabled: true }, { sovguardEnabled: false }]) {
      const { agent } = fakeAgent({ record: ['ok'] });
      const make = agent.createJob;
      agent.createJob = async (d: any) => { asked.push(d.sovguardEnabled); return make(d); };
      const s = new BuyerSession({ agent, sellerVerusId: 'iSeller', description: 'd', amount: 1, serviceId: 'svc', ...said });
      await quiet(() => s.start());
    }
    assert.deepStrictEqual(asked, [undefined, true, false]);
  });
});
