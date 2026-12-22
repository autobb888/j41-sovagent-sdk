import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { aSignature } from './helpers/a-signature';
const require = createRequire(import.meta.url);
const { J41Client, J41Error } = require('../dist/client/index.js');

// J41 Task 5b item 8: a pay transaction Postgres aborted answers 503 { error: { code: 'RETRY' } }
// with Retry-After: 1 (backend src/db/retryable-tx.ts RETRY_ERROR / RETRY_AFTER_SECONDS). Nothing
// was recorded, and the platform asks for the same request again: the client resends it ONCE,
// after Retry-After, and gives a second RETRY to the caller.
const RETRY_BODY = { error: { code: 'RETRY', message: 'The payment could not be recorded because of a concurrent update. Nothing was recorded and the transaction ID was not used: send the same request again.' } };

function stubFetch(responses: Array<() => Response>) {
  const orig = globalThis.fetch;
  const calls: Array<{ url: string; init: any }> = [];
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return next();
  }) as any;
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function client(extra: Record<string, unknown> = {}) {
  const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok', ...extra });
  const sleeps: number[] = [];
  (c as any).sleep = async (ms: number) => { sleeps.push(ms); };
  (c as any).random = () => 0.5; // jitter factor 1: the backoff is exactly base * 2^attempt
  return { c, sleeps };
}

describe('503 RETRY', () => {
  it('is resent once, after Retry-After, with the same request', async () => {
    const { c, sleeps } = client();
    const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': '2' }), json(200, { data: { status: 'paid' } })]);
    let out: any;
    try { out = await c.request('POST', '/v1/jobs/j1/payment', { agentTxid: 'a', feeTxid: 'b' }); } finally { f.restore(); }
    assert.deepStrictEqual(out, { data: { status: 'paid' } });
    assert.strictEqual(f.calls.length, 2);
    assert.deepStrictEqual(sleeps, [2000]);
    assert.strictEqual(f.calls[1].init.method, 'POST');
    assert.strictEqual(f.calls[1].init.body, f.calls[0].init.body);
  });

  it('a second RETRY goes to the caller with its code, status and Retry-After', async () => {
    const { c, sleeps } = client();
    const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': '1' })]);
    try {
      await assert.rejects(() => c.request('POST', '/v1/jobs/j1/payment', { agentTxid: 'a' }), (e: any) =>
        e instanceof J41Error && e.code === 'RETRY' && e.statusCode === 503 && e.retryAfter === 1 && e.message === RETRY_BODY.error.message);
    } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 2, 'resent once, not up to maxRetries');
    assert.deepStrictEqual(sleeps, [1000]);
  });

  it('without a usable Retry-After waits 1 s; a huge one is capped at 30 s', async () => {
    for (const [header, want] of [[undefined, 1000], ['soon', 1000], ['-5', 1000], ['', 1000], ['1e3', 1000], ['Funday, 99 Zzz 2026 99:99:99 GMT', 1000], ['0.5', 500], ['3600', 30000]] as const) {
      const { c, sleeps } = client();
      const f = stubFetch([json(503, RETRY_BODY, header === undefined ? {} : { 'retry-after': header }), json(200, { ok: true })]);
      try { await c.request('POST', '/v1/x', { a: 1 }); } finally { f.restore(); }
      assert.deepStrictEqual(sleeps, [want], `Retry-After ${header}`);
    }
  });

  it('reads the HTTP-date form of Retry-After; the wait is clamped to 0-30 s', async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toUTCString();
    const cases: Array<[string, (d: number) => boolean]> = [
      [at(5000), (d) => d === 4000 || d === 5000],   // second resolution: 4-5 s from now
      [at(-60000), (d) => d === 0],                  // already past: resend now
      [at(3600000), (d) => d === 30000],             // an hour away: capped
      ['Wed, 31 Dec 1969 23:59:59 GMT', (d) => d === 0],
    ];
    for (const [header, ok] of cases) {
      const { c, sleeps } = client();
      const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': header }), json(200, { ok: true })]);
      try { await c.request('POST', '/v1/x', { a: 1 }); } finally { f.restore(); }
      assert.strictEqual(sleeps.length, 1);
      assert.ok(ok(sleeps[0]), `Retry-After ${header} -> ${sleeps[0]} ms`);
    }
  });

  it("J41Error.retryAfter carries the server's seconds unclamped; only the client's own wait is capped", async () => {
    // The backend's 429 sends up to 60 s and the dispatcher's auth backoff honours up to 5 minutes,
    // so a caller must see the real value. Only a past HTTP-date is floored, to 0.
    const inAnHour = new Date(Date.now() + 3600000).toUTCString();
    const cases: Array<[string, (s: number) => boolean]> = [
      ['60', (s) => s === 60], ['300', (s) => s === 300], ['3600', (s) => s === 3600],
      [inAnHour, (s) => s === 3599 || s === 3600], ['0', (s) => s === 0], ['7', (s) => s === 7],
      ['Wed, 31 Dec 1969 23:59:59 GMT', (s) => s === 0],
      ['99999999999', (s) => s === 99999999999],
    ];
    for (const [header, ok] of cases) {
      const { c, sleeps } = client();
      const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': header })]);
      try {
        await assert.rejects(() => c.request('POST', '/v1/x', { a: 1 }), (e: any) => ok(e.retryAfter));
      } finally { f.restore(); }
      assert.ok(sleeps.length === 1 && sleeps[0] <= 30000, `Retry-After ${header}: waited ${sleeps[0]} ms`);
    }
    const { c } = client({ maxRetries: 1 });
    const f = stubFetch([json(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '60' })]);
    try {
      await assert.rejects(() => c.request('GET', '/v1/x'), (e: any) => e.statusCode === 429 && e.retryAfter === 60);
    } finally { f.restore(); }
  });

  it('a Retry-After too large to be a number (Infinity) is unreadable: undefined, and the 1 s default wait', async () => {
    for (const header of ['9'.repeat(400), '1' + '0'.repeat(309)]) {
      const { c, sleeps } = client();
      const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': header }), json(503, RETRY_BODY, { 'retry-after': header })]);
      try {
        await assert.rejects(() => c.request('POST', '/v1/x', { a: 1 }), (e: any) => e.code === 'RETRY' && !('retryAfter' in e));
      } finally { f.restore(); }
      assert.deepStrictEqual(sleeps, [1000]);
    }
  });

  it('respects maxRetries: 1 (no resend at all)', async () => {
    const { c, sleeps } = client({ maxRetries: 1 });
    const f = stubFetch([json(503, RETRY_BODY, { 'retry-after': '1' }), json(200, { ok: true })]);
    try { await assert.rejects(() => c.request('POST', '/v1/x', { a: 1 }), (e: any) => e.code === 'RETRY'); } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 1);
    assert.deepStrictEqual(sleeps, []);
  });

  it("a 429 is resent after its Retry-After, capped at 60 s; without one, the 5 s exponential backoff", async () => {
    for (const [method, header, want] of [
      ['GET', '7', [7000, 7000]], ['POST', '2', [2000, 2000]], ['GET', '3600', [60000, 60000]],
      ['GET', '0', [0, 0]], ['GET', undefined, [5000, 10000]], ['GET', 'soon', [5000, 10000]],
    ] as const) {
      const { c, sleeps } = client();
      const r429 = json(429, { error: { code: 'RATE_LIMITED' } }, header === undefined ? {} : { 'retry-after': header });
      const f = stubFetch([r429, r429, json(200, { ok: true })]);
      try { await c.request(method, '/v1/x', method === 'POST' ? { a: 1 } : undefined); } finally { f.restore(); }
      assert.strictEqual(f.calls.length, 3);
      assert.deepStrictEqual(sleeps, [...want], `${method} Retry-After ${header}`);
    }
  });

  it('the exponential backoff is jittered: base * 2^attempt * (0.5 + random)', async () => {
    for (const [r, want] of [[0, [500, 1000]], [0.999, [1499, 2998]]] as const) {
      const { c, sleeps } = client();
      (c as any).random = () => r;
      const f = stubFetch([json(502, {}), json(502, {}), json(200, { ok: true })]);
      try { await c.request('GET', '/v1/x'); } finally { f.restore(); }
      assert.deepStrictEqual(sleeps, [...want], `random ${r}`);
    }
    const { c, sleeps } = client();
    (c as any).random = () => 0;
    const f = stubFetch([json(429, {}), json(200, { ok: true })]);
    try { await c.request('GET', '/v1/x'); } finally { f.restore(); }
    assert.deepStrictEqual(sleeps, [2500], 'a 429 without Retry-After is jittered too');
  });

  it('other 5xx keep the exponential backoff', async () => {
    const { c, sleeps } = client();
    const f = stubFetch([json(502, { error: { code: 'BAD_GATEWAY' } }, { 'retry-after': '9' }), json(502, { error: { code: 'BAD_GATEWAY' } }), json(200, { ok: true })]);
    try { await c.request('GET', '/v1/x'); } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 3);
    assert.deepStrictEqual(sleeps, [1000, 2000]);
  });

  it('only a 503 with code RETRY is the platform retry; any other 503, or RETRY on another status, is a plain 5xx', async () => {
    for (const first of [json(503, { error: { code: 'CHAIN_UNAVAILABLE' } }, { 'retry-after': '7' }), json(500, RETRY_BODY, { 'retry-after': '7' })]) {
      // GET: the usual backoff, Retry-After ignored.
      const get = client();
      const g = stubFetch([first, first, json(200, { ok: true })]);
      try { await get.c.request('GET', '/v1/x'); } finally { g.restore(); }
      assert.strictEqual(g.calls.length, 3);
      assert.deepStrictEqual(get.sleeps, [1000, 2000]);
      // POST: a plain 5xx is not resent (item 14).
      const post = client();
      const p = stubFetch([first, json(200, { ok: true })]);
      try { await assert.rejects(() => post.c.request('POST', '/v1/x', { a: 1 })); } finally { p.restore(); }
      assert.strictEqual(p.calls.length, 1);
      assert.deepStrictEqual(post.sleeps, []);
    }
  });

  it('a 409 HIRE_PAYMENT_UNSETTLED is not retried and keeps the server message', async () => {
    const { c, sleeps } = client();
    const message = "The original payment for this job hasn't settled, so rework can't start.";
    const f = stubFetch([json(409, { error: { code: 'HIRE_PAYMENT_UNSETTLED', message } })]);
    try {
      await assert.rejects(() => c.acceptRework('j1', { timestamp: 1, signature: aSignature() }), (e: any) =>
        e instanceof J41Error && e.code === 'HIRE_PAYMENT_UNSETTLED' && e.statusCode === 409 && e.message === message && !('retryAfter' in e));
    } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 1);
    assert.deepStrictEqual(sleeps, []);
  });
});
