import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { J41Client, J41Error } = require('../dist/client/index.js');
const { buildPayment } = require('../dist/tx/payment.js');
const { generateKeypair } = require('../dist/identity/keypair.js');

// J41 Task 5b item 17 (I1). Resending the SAME signed rawhex cannot pay twice: the daemon keys a
// transaction by its txid, so the copy is either refused or recognised. broadcast() is therefore
// marked idempotent and resent like a GET (5xx, 429, any network error), byte-for-byte, never
// rebuilt or re-signed.
//
// What the daemon answers for a copy it already has (VerusCoin src/rpc/rawtransaction.cpp
// sendrawtransaction, release v1.2.16-1, lines 1311-1331):
//   - in the mempool: no error; it relays and returns the txid (the normal 200 path).
//   - in the chain: JSONRPCError(RPC_TRANSACTION_ALREADY_IN_CHAIN = -27,
//     "transaction already in block chain"). The backend (src/api/routes/transactions.ts) sends
//     that as 400 { code: 'TX_REJECTED', detail: '-27 - transaction already in block chain' }.
//     verus-wiki docs/command-reference/rawtransactions.md:442 lists the same text.
// The client maps the second one to success with the txid computed from the rawhex it sent.

function stubFetch(responses: Array<() => Response>) {
  const orig = globalThis.fetch;
  const calls: Array<{ url: string; init: any }> = [];
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    return responses[Math.min(calls.length - 1, responses.length - 1)]();
  }) as any;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const json = (status: number, body: unknown = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const netError = (code: string) => () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${code} (stub)`), { code }) });
};
function client() {
  const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return c;
}

// A real signed Verus testnet payment, and the txid utxo-lib gives it.
const kp = generateKeypair('verustest');
const built = buildPayment({
  wif: kp.wif, toAddress: kp.address, amount: 1, changeAddress: kp.address, network: 'verustest',
  utxos: [{ txid: '11'.repeat(32), vout: 0, satoshis: 5_000_000_00 }], returnDetails: true,
});
const RAWHEX: string = built.rawhex;
const TXID: string = built.changeUtxo.txid;

const BROADCAST_FAILED = json(502, { error: { code: 'BROADCAST_FAILED', message: 'Failed to broadcast transaction. Try again later.' } });
const rejected = (detail: string, code = 'TX_REJECTED') => json(400, { error: { code, message: 'Transaction rejected by the network', detail } });
const IN_CHAIN = rejected('-27 - transaction already in block chain');
const BROADCAST_OK = json(200, { data: { txid: TXID, status: 'broadcast' } });

describe('broadcast: the same rawhex is resent, and "already in chain" is success', () => {
  it('a 502 is resent with the identical rawhex, and the resend returns the txid', async () => {
    const f = stubFetch([BROADCAST_FAILED, BROADCAST_OK]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'broadcast' });
    assert.strictEqual(f.calls.length, 2);
    for (const call of f.calls) {
      assert.strictEqual(call.url, 'https://api.example.com/v1/tx/broadcast');
      assert.strictEqual(call.init.method, 'POST');
      assert.strictEqual(call.init.body, JSON.stringify({ rawhex: RAWHEX }));
    }
  });

  it('a socket reset after sending, a 500, 503 or 504 is resent too', async () => {
    for (const first of [netError('UND_ERR_SOCKET'), netError('ECONNRESET'), json(500), json(503), json(504)]) {
      const f = stubFetch([first, BROADCAST_OK]);
      let out: any;
      try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
      assert.strictEqual(out.txid, TXID);
      assert.strictEqual(f.calls.length, 2);
    }
  });

  it('"transaction already in block chain" returns the locally computed txid', async () => {
    const f = stubFetch([IN_CHAIN]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' });
    assert.strictEqual(f.calls.length, 1);
  });

  it('a 502 whose resend finds the tx already mined returns the local txid', async () => {
    const f = stubFetch([BROADCAST_FAILED, IN_CHAIN]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' });
    assert.strictEqual(f.calls.length, 2);
    assert.strictEqual(f.calls[1].init.body, f.calls[0].init.body);
  });

  it('the wiki\'s capitalised "Transaction already in block chain" counts too', async () => {
    const f = stubFetch([rejected('-27 - Transaction already in block chain')]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' });
  });

  it('the local txid is the same for upper-case hex (the daemon reads both)', async () => {
    const f = stubFetch([IN_CHAIN]);
    let out: any;
    try { out = await client().broadcast(RAWHEX.toUpperCase()); } finally { f.restore(); }
    assert.strictEqual(out.txid, TXID);
  });

  it('every other rejection still throws, and is not resent', async () => {
    for (const detail of ['-26 - 16: mandatory-script-verify-flag-failed', '-25 - Missing inputs', '-22 - TX decode failed', '-26 - 18: bad-txns-inputs-spent']) {
      const f = stubFetch([rejected(detail), BROADCAST_OK]);
      try {
        await assert.rejects(() => client().broadcast(RAWHEX), (e: any) => e instanceof J41Error && e.code === 'TX_REJECTED' && e.detail === detail);
      } finally { f.restore(); }
      assert.strictEqual(f.calls.length, 1, detail);
    }
  });

  it('the already-in-chain text only counts in a TX_REJECTED', async () => {
    const f = stubFetch([rejected('-27 - transaction already in block chain', 'VALIDATION_ERROR')]);
    try {
      await assert.rejects(() => client().broadcast(RAWHEX), (e: any) => e instanceof J41Error && e.code === 'VALIDATION_ERROR');
    } finally { f.restore(); }
  });

  it('no txid is invented from a rawhex that is not hex', async () => {
    for (const bad of ['zz', 'abc', '']) {
      const f = stubFetch([IN_CHAIN]);
      try {
        await assert.rejects(() => client().broadcast(bad), (e: any) => e instanceof J41Error && e.code === 'TX_REJECTED');
      } finally { f.restore(); }
    }
  });
});

describe('the per-call idempotent option', () => {
  it('a POST marked idempotent is resent like a GET; unmarked or false it is not', async () => {
    for (const [opts, want] of [[{ idempotent: true }, 2], [{ idempotent: false }, 1], [undefined, 1]] as const) {
      for (const first of [json(502), netError('UND_ERR_SOCKET')]) {
        const f = stubFetch([first, json(200, { ok: true })]);
        try { await client().request('POST', '/v1/x', { a: 1 }, opts); } catch { /* counted below */ } finally { f.restore(); }
        assert.strictEqual(f.calls.length, want, JSON.stringify(opts));
      }
    }
  });

  it('resolveNames (a read behind a POST) is resent after a 502', async () => {
    const f = stubFetch([json(502), json(200, { data: { iAbc: 'alice@' } })]);
    let out: any;
    try { out = await client().resolveNames(['iAbc']); } finally { f.restore(); }
    assert.deepStrictEqual(out, { iAbc: 'alice@' });
    assert.strictEqual(f.calls.length, 2);
    assert.strictEqual(f.calls[1].init.body, f.calls[0].init.body);
  });
});
