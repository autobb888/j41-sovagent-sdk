import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { J41Client, J41Error } = require('../dist/client/index.js');
const { buildPayment } = require('../dist/tx/payment.js');
const { generateKeypair } = require('../dist/identity/keypair.js');

// J41 Task 5b item 17 (I1) and its fix round. Resending the SAME signed rawhex cannot pay twice:
// the daemon keys a transaction by its txid, so the copy is either refused or recognised.
// broadcast() is therefore marked idempotent and resent like a GET (5xx, 429, any network error)
// and also on the SDK's own timeout, byte-for-byte, never rebuilt or re-signed.
//
// What the daemon answers for a copy it already has (VerusCoin src/rpc/rawtransaction.cpp
// sendrawtransaction, release v1.2.16-1, lines 1311-1331):
//   - in the mempool: no error; it relays and returns the txid (the normal 200 path).
//   - in the chain: JSONRPCError(RPC_TRANSACTION_ALREADY_IN_CHAIN = -27,
//     "transaction already in block chain"). The backend (src/api/routes/transactions.ts) sends
//     that as 400 { code: 'TX_REJECTED', detail: '-27 - transaction already in block chain' }.
//     verus-wiki docs/command-reference/rawtransactions.md:442 lists the same text.
// DecodeHexTx ignores trailing bytes, so "already in chain" can be about a DIFFERENT txid than
// sha256d(rawhex). The client returns success only after GET /v1/tx/status/<local txid> finds it.
// The daemon refuses a copy for other reasons too. It knows "in the chain" only by the coins that are left of it: once
// every output is spent, the copy is refused for its inputs. And it checks the expiry before it looks whether it knows the
// transaction: from three blocks before the last one that can have it, every copy is "tx-expiring-soon", mined or not. So
// the client asks for the txid after every refusal.

const BASE = 'https://api.example.com';
type Route = () => Response;
/** Broadcasts get `broadcast` in order (last one repeats); status lookups go to `status(txid)`. */
function stubFetch(broadcast: Route[], status: (txid: string) => Response = echoStatus) {
  const orig = globalThis.fetch;
  const calls: Array<{ url: string; init: any }> = [];
  const statusCalls: string[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const m = /\/v1\/tx\/status\/([^/?]+)$/.exec(url);
    if (m) { statusCalls.push(decodeURIComponent(m[1])); return status(decodeURIComponent(m[1])); }
    calls.push({ url, init });
    return broadcast[Math.min(calls.length - 1, broadcast.length - 1)]();
  }) as any;
  return { calls, statusCalls, restore: () => { globalThis.fetch = orig; } };
}
const res = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const json = (status: number, body: unknown = {}) => () => res(status, body);
/** The daemon knows every txid it is asked about (the real route echoes getrawtransaction's txid). */
function echoStatus(txid: string) { return res(200, { data: { txid, confirmations: 3, confirmed: true } }); }
const notFound = () => res(404, { error: { code: 'TX_NOT_FOUND', message: 'Transaction not found' } });
const netError = (code: string) => () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${code} (stub)`), { code }) });
};
/** A fetch that never answers: only the client's own timeout ends it. */
const hang = (init: any) => new Promise<Response>((_, reject) =>
  init.signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }))));
function client(extra: Record<string, unknown> = {}) {
  const c = new J41Client({ apiUrl: BASE, sessionToken: 'tok', ...extra });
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
const notAmbiguous = (e: any) => !('broadcastAmbiguous' in e) && !('txid' in e);

describe('broadcast: the same rawhex is resent, and "already in chain" is success', () => {
  it('a 502 is resent with the identical rawhex, and the resend returns the txid', async () => {
    const f = stubFetch([BROADCAST_FAILED, BROADCAST_OK]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'broadcast' });
    assert.strictEqual(f.calls.length, 2);
    for (const call of f.calls) {
      assert.strictEqual(call.url, `${BASE}/v1/tx/broadcast`);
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

  it("the SDK's own timeout is resent too (a slow daemon surfaces as TIMEOUT)", async () => {
    const orig = globalThis.fetch;
    const bodies: string[] = [];
    globalThis.fetch = (async (_url: string, init: any) => {
      bodies.push(init.body);
      return bodies.length === 1 ? hang(init) : res(200, { data: { txid: TXID, status: 'broadcast' } });
    }) as any;
    let out: any;
    try { out = await client({ timeout: 20 }).broadcast(RAWHEX); } finally { globalThis.fetch = orig; }
    assert.deepStrictEqual(out, { txid: TXID, status: 'broadcast' });
    assert.strictEqual(bodies.length, 2);
    assert.strictEqual(bodies[1], bodies[0]);
  });

  it('"transaction already in block chain" returns the local txid once tx-status finds it', async () => {
    const f = stubFetch([IN_CHAIN]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' });
    assert.strictEqual(f.calls.length, 1);
    assert.deepStrictEqual(f.statusCalls, [TXID]);
  });

  it('the daemon says that it is mined, so tx-status need only know it', async () => {
    const f = stubFetch([IN_CHAIN], (txid) => res(200, { data: { txid, confirmations: 0, confirmed: false } }));
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
    assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' });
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

  it('trailing bytes: "already in chain" is never success, and is ambiguous carrying the padded-bytes hash', async () => {
    // DecodeHexTx stops after the transaction, so RAWHEX + '00' gets "already in block chain" for
    // TXID while sha256d of the padded bytes is a txid the network does not have: no success. But
    // the daemon did say a tx decoded from these bytes is mined, so the payment may be live:
    // ambiguous. The carried txid is the padded hash, which never appears on chain.
    for (const suffix of ['00', 'deadbeef']) {
      const f = stubFetch([IN_CHAIN], (txid) => (txid === TXID ? echoStatus(txid) : notFound()));
      let err: any;
      try { await client().broadcast(RAWHEX + suffix); } catch (e) { err = e; } finally { f.restore(); }
      assert.ok(err instanceof J41Error && err.code === 'TX_REJECTED' && err.statusCode === 400, `got ${err}`);
      assert.strictEqual(err.broadcastAmbiguous, true);
      assert.strictEqual(err.txid, f.statusCalls[0]);
      assert.notStrictEqual(err.txid, TXID);
      assert.strictEqual(f.statusCalls.length, 1);
    }
  });

  it('a -27 whose tx-status says 404 is ambiguous (the daemon just said these bytes are mined)', async () => {
    const f = stubFetch([IN_CHAIN], notFound);
    try {
      await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
        e instanceof J41Error && e.code === 'TX_REJECTED' && e.broadcastAmbiguous === true && e.txid === TXID);
    } finally { f.restore(); }
  });

  it('tx-status answering for another txid is not a confirmation (ambiguous, never success)', async () => {
    const f = stubFetch([IN_CHAIN], () => res(200, { data: { txid: 'ab'.repeat(32), confirmations: 1, confirmed: true } }));
    try {
      await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
        e instanceof J41Error && e.code === 'TX_REJECTED' && e.broadcastAmbiguous === true && e.txid === TXID);
    } finally { f.restore(); }
  });

  it('tx-status unreachable: the original error, marked ambiguous with the local txid', async () => {
    const f = stubFetch([IN_CHAIN], () => res(502, { error: { code: 'RPC_ERROR' } }));
    try {
      await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
        e instanceof J41Error && e.code === 'TX_REJECTED' && e.broadcastAmbiguous === true && e.txid === TXID);
    } finally { f.restore(); }
  });

  it('a copy of a mined transaction that is refused for its expiry or its inputs: still a success', async () => {
    for (const detail of ['tx-expiring-soon', '-25 - Missing inputs', '-26 - 16: bad-txns-inputs-missing', '-26 - 16: bad-txns-inputs-spent']) {
      const f = stubFetch([rejected(detail)]);
      let out: any;
      try { out = await client().broadcast(RAWHEX); } finally { f.restore(); }
      assert.deepStrictEqual(out, { txid: TXID, status: 'already-in-chain' }, detail);
      assert.deepStrictEqual(f.statusCalls, [TXID]);
    }
  });

  it('a refusal is definite only when the daemon doesn\'t know the transaction', async () => {
    const asked: Array<[string, Response]> = [
      ['in no block', res(200, { data: { txid: TXID, confirmations: 0, confirmed: false } })],
      ['another txid', res(200, { data: { txid: 'ab'.repeat(32), confirmations: 1, confirmed: true } })],
      ['no answer', res(502, { error: { code: 'RPC_ERROR' } })],
      ['a 404 that isn\'t about the transaction', res(404, {})],
    ];
    for (const [what, status] of asked) {
      const f = stubFetch([rejected('-25 - Missing inputs')], () => status.clone());
      try {
        await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
          e instanceof J41Error && e.detail === '-25 - Missing inputs' && e.broadcastAmbiguous === true && e.txid === TXID, what);
      } finally { f.restore(); }
    }
  });

  it('every other rejection still throws, is not resent, and is not ambiguous', async () => {
    for (const detail of ['-26 - 16: mandatory-script-verify-flag-failed', '-25 - Missing inputs', '-22 - TX decode failed', '-26 - 18: bad-txns-inputs-spent']) {
      const f = stubFetch([rejected(detail), BROADCAST_OK], notFound);
      try {
        await assert.rejects(() => client().broadcast(RAWHEX), (e: any) => e instanceof J41Error && e.code === 'TX_REJECTED' && e.detail === detail && notAmbiguous(e));
      } finally { f.restore(); }
      assert.strictEqual(f.calls.length, 1, detail);
      assert.deepStrictEqual(f.statusCalls, [TXID], detail);
    }
  });

  it('the phrase only counts as the whole daemon message, in the backend\'s "<code> - <message>" form', async () => {
    for (const detail of [
      '-26 - bad-txns-oversize: transaction already in block chain',   // embedded after another reason
      '-26 - 64: wrapped: -27 - transaction already in block chain',   // the whole form, inside another
      '-27 - transaction already in block chain; bad-txns-inputs-spent', // followed by more
      'transaction already in block chain',                              // no code
      '- transaction already in block chain',                            // a dash but no code
    ]) {
      const f = stubFetch([rejected(detail)], notFound);
      try {
        await assert.rejects(() => client().broadcast(RAWHEX), (e: any) => e instanceof J41Error && e.detail === detail && notAmbiguous(e), detail);
      } finally { f.restore(); }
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
        await assert.rejects(() => client().broadcast(bad), (e: any) => e instanceof J41Error && e.code === 'TX_REJECTED' && notAmbiguous(e));
      } finally { f.restore(); }
      assert.deepStrictEqual(f.statusCalls, []);
    }
  });
});

describe('broadcast: a failure whose outcome is unknown carries the local txid', () => {
  const ambiguous = (code: string) => (e: any) => e instanceof J41Error && e.code === code && e.broadcastAmbiguous === true && e.txid === TXID;

  it('502 on every attempt -> the 502, with txid and broadcastAmbiguous', async () => {
    const f = stubFetch([BROADCAST_FAILED]);
    try { await assert.rejects(() => client().broadcast(RAWHEX), ambiguous('BROADCAST_FAILED')); } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 3);
  });

  it('500 on every attempt -> ambiguous too (any 5xx, not only 502)', async () => {
    const f = stubFetch([json(500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } })]);
    try { await assert.rejects(() => client().broadcast(RAWHEX), ambiguous('INTERNAL_ERROR')); } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 3);
  });

  it('timeout on every attempt -> TIMEOUT, with txid and broadcastAmbiguous', async () => {
    const orig = globalThis.fetch;
    let n = 0;
    globalThis.fetch = (async (_url: string, init: any) => { n++; return hang(init); }) as any;
    try { await assert.rejects(() => client({ timeout: 20 }).broadcast(RAWHEX), ambiguous('TIMEOUT')); } finally { globalThis.fetch = orig; }
    assert.strictEqual(n, 3);
  });

  it('a socket error after sending on every attempt -> a J41Error NETWORK_ERROR keeping the cause', async () => {
    const f = stubFetch([netError('UND_ERR_SOCKET')]);
    try {
      await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
        ambiguous('NETWORK_ERROR')(e) && e.cause instanceof TypeError && e.cause.cause.code === 'UND_ERR_SOCKET');
    } finally { f.restore(); }
  });

  it('a 200 whose body could not be read (the broadcast went through) is ambiguous', async () => {
    const f = stubFetch([() => new Response('<html>proxy</html>', { status: 200 })]);
    try { await assert.rejects(() => client().broadcast(RAWHEX), ambiguous('PARSE_ERROR')); } finally { f.restore(); }
  });

  it('a 2xx without a 64-hex data.txid is ambiguous, not returned as is', async () => {
    for (const body of [{}, { data: {} }, { data: { status: 'broadcast' } }, { data: { txid: '' } }, { data: { txid: 'abc' } },
      { data: { txid: 'zz'.repeat(32) } }, { data: { txid: 42 } }, { data: { txid: [TXID] } }, { data: TXID }, { data: null }, { data: { txid: TXID + '00' } }]) {
      const f = stubFetch([json(200, body)]);
      try {
        await assert.rejects(() => client().broadcast(RAWHEX), (e: any) =>
          e instanceof J41Error && e.code === 'BROADCAST_RESPONSE_INVALID' && e.broadcastAmbiguous === true && e.txid === TXID, JSON.stringify(body));
      } finally { f.restore(); }
      assert.strictEqual(f.calls.length, 1, 'a 2xx is not resent');
    }
    const upper = stubFetch([json(200, { data: { txid: TXID.toUpperCase(), status: 'broadcast' } })]);
    let out: any;
    try { out = await client().broadcast(RAWHEX); } finally { upper.restore(); }
    assert.strictEqual(out.txid, TXID.toUpperCase(), 'upper-case hex is still a txid');
  });

  it('an ambiguous attempt makes a later definite refusal ambiguous too', async () => {
    const f = stubFetch([BROADCAST_FAILED, rejected('-26 - 18: bad-txns-inputs-spent')], notFound);
    try { await assert.rejects(() => client().broadcast(RAWHEX), ambiguous('TX_REJECTED')); } finally { f.restore(); }
  });

  it('requests that certainly never ran are not ambiguous: refused connect, 429, a 4xx', async () => {
    for (const first of [netError('ECONNREFUSED'), json(429, { error: { code: 'RATE_LIMITED' } }), json(401, { error: { code: 'UNAUTHORIZED' } }), json(400, { error: { code: 'VALIDATION_ERROR' } })]) {
      const f = stubFetch([first]);
      try { await assert.rejects(() => client().broadcast(RAWHEX), (e: any) => notAmbiguous(e)); } finally { f.restore(); }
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

  it('a client timeout is resent only for a call marked idempotent', async () => {
    for (const [method, opts, want] of [['POST', { idempotent: true }, 2], ['POST', undefined, 1], ['GET', undefined, 1]] as const) {
      const orig = globalThis.fetch;
      let n = 0;
      globalThis.fetch = (async (_url: string, init: any) => { n++; return n === 1 ? hang(init) : res(200, { ok: true }); }) as any;
      try { await client({ timeout: 20 }).request(method, '/v1/x', method === 'POST' ? { a: 1 } : undefined, opts); } catch { /* counted below */ } finally { globalThis.fetch = orig; }
      assert.strictEqual(n, want, `${method} ${JSON.stringify(opts)}`);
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
