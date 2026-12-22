import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { aSignature } from './helpers/a-signature';
const require = createRequire(import.meta.url);
const { J41Client, J41Error } = require('../dist/client/index.js');

// J41 Task 5b item 14: the client used to resend EVERY method on any 5xx or network error. A POST
// that the server ran but answered 502 (or whose socket reset after sending) could run twice, e.g.
// a second job. Now:
//   GET/HEAD: unchanged (any 5xx, 429, any network error).
//   POST/PUT/PATCH/DELETE: only 429, the explicit 503 RETRY (once), and network errors that prove
//   the request never reached the server (ECONNREFUSED, ENOTFOUND, EAI_AGAIN, connect timeout).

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
// Node's fetch rejects with TypeError('fetch failed') and the socket error as `cause`.
const netError = (code: string) => () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`${code} (stub)`), { code }) });
};
const OK = json(200, { ok: true });

function client() {
  const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return c;
}
async function attempts(method: string, first: () => Response): Promise<number> {
  const f = stubFetch([first, OK]);
  try { await client().request(method, '/v1/jobs', method === 'GET' || method === 'HEAD' ? undefined : { a: 1 }); } catch { /* counted below */ } finally { f.restore(); }
  return f.calls.length;
}

describe('non-idempotent requests are not resent after they may have run', () => {
  it('a POST that gets a 502 is not resent', async () => {
    const f = stubFetch([json(502, { error: { code: 'BAD_GATEWAY', message: 'upstream' } }), OK]);
    try {
      await assert.rejects(() => client().request('POST', '/v1/jobs', { serviceId: 's' }), (e: any) => e instanceof J41Error && e.statusCode === 502);
    } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 1);
  });

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    it(`${method}: no resend on 500/502/503 (not RETRY)/504 or a reset after sending`, async () => {
      for (const first of [json(500), json(502), json(503, { error: { code: 'CHAIN_UNAVAILABLE' } }), json(504), netError('UND_ERR_SOCKET'), netError('ECONNRESET'), netError('UND_ERR_HEADERS_TIMEOUT')]) {
        assert.strictEqual(await attempts(method, first), 1, method);
      }
    });
    it(`${method}: resent on 429, on 503 RETRY, and when the request never reached the server`, async () => {
      for (const first of [json(429), json(503, { error: { code: 'RETRY' } }), netError('ECONNREFUSED'), netError('ENOTFOUND'), netError('EAI_AGAIN'), netError('UND_ERR_CONNECT_TIMEOUT')]) {
        assert.strictEqual(await attempts(method, first), 2, method);
      }
    });
  }

  it('a connection that failed on every address (AggregateError) counts only if every attempt never connected', async () => {
    // Shaped like Node's own: NodeAggregateError (lib/internal/errors.js) sets `.code` to the FIRST
    // error's code. Probed on Node 22 with net.connect({ autoSelectFamily: true }) to a closed port
    // on two addresses: AggregateError, code 'ECONNREFUSED', errors ['ECONNREFUSED', 'ECONNREFUSED'].
    const aggregate = (codes: string[]) => () => {
      const errors = codes.map((code) => Object.assign(new Error(code), { code }));
      const cause = Object.assign(new AggregateError(errors, 'connect failed'), { code: errors[0]?.code });
      throw Object.assign(new TypeError('fetch failed'), { cause });
    };
    assert.strictEqual(await attempts('POST', aggregate(['ECONNREFUSED', 'ECONNREFUSED'])), 2);
    assert.strictEqual(await attempts('POST', aggregate(['ECONNREFUSED', 'ECONNRESET'])), 1, 'the first code alone must not decide');
    assert.strictEqual(await attempts('POST', aggregate(['ECONNRESET', 'ECONNREFUSED'])), 1);
    assert.strictEqual(await attempts('POST', aggregate([])), 1);
  });

  it('a top-level AggregateError (no fetch wrapper) is read the same way', async () => {
    const aggregate = (codes: string[]) => () => {
      const errors = codes.map((code) => Object.assign(new Error(code), { code }));
      throw Object.assign(new AggregateError(errors, 'connect failed'), { code: errors[0]?.code });
    };
    assert.strictEqual(await attempts('POST', aggregate(['ECONNREFUSED', 'ECONNREFUSED'])), 2);
    assert.strictEqual(await attempts('POST', aggregate(['ECONNREFUSED', 'ECONNRESET'])), 1, 'the first code alone must not decide');
  });

  it('maxRetries: 0 (or any value below 1, or not finite) still makes one attempt and throws the real error', async () => {
    for (const maxRetries of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const ok = stubFetch([OK]);
      let out: any;
      try { out = await new J41Client({ apiUrl: 'https://api.example.com', maxRetries }).request('GET', '/v1/x'); } finally { ok.restore(); }
      assert.deepStrictEqual(out, { ok: true }, `maxRetries ${maxRetries}`);
      assert.strictEqual(ok.calls.length, 1);

      const r502 = json(502, { error: { code: 'BAD_GATEWAY' } });
      const bad = stubFetch([r502, r502, r502, r502, OK]);
      const c = new J41Client({ apiUrl: 'https://api.example.com', maxRetries });
      (c as any).sleep = async () => {};
      try {
        await assert.rejects(() => c.request('GET', '/v1/x'), (e: any) => e instanceof J41Error && e.statusCode === 502, `maxRetries ${maxRetries}`);
      } finally { bad.restore(); }
      assert.strictEqual(bad.calls.length, 1);
    }
  });

  it('a lowercase method name is read the same way', async () => {
    for (const [method, want] of [['get', 2], ['head', 2], ['post', 1]] as const) {
      const f = stubFetch([json(502), OK]);
      try { await client().request(method, '/v1/jobs', method === 'post' ? { a: 1 } : undefined); } catch { /* counted below */ } finally { f.restore(); }
      assert.strictEqual(f.calls.length, want, method);
    }
  });

  it('a 403 is not re-authed or resent, whatever the method; a 401 still is', async () => {
    for (const method of ['GET', 'POST']) {
      for (const [status, wantReauth, wantCalls] of [[403, 0, 1], [401, 1, 2]] as const) {
        let reauth = 0;
        const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok', onSessionExpired: async () => { reauth++; } });
        (c as any).sleep = async () => {};
        const f = stubFetch([json(status, { error: { code: 'FORBIDDEN', message: 'no' } }), OK]);
        try { await c.request(method, '/v1/jobs', method === 'POST' ? { a: 1 } : undefined); } catch { /* counted below */ } finally { f.restore(); }
        assert.strictEqual(reauth, wantReauth, `${method} ${status} re-auth`);
        assert.strictEqual(f.calls.length, wantCalls, `${method} ${status} calls`);
      }
    }
  });

  it('a fetch that throws the socket error itself (code on the error, no cause) is read the same way', async () => {
    const bare = (code: string) => () => { throw Object.assign(new Error(`connect ${code}`), { code }); };
    assert.strictEqual(await attempts('POST', bare('ECONNREFUSED')), 2);
    assert.strictEqual(await attempts('POST', bare('ECONNRESET')), 1);
  });

  it('GET and HEAD keep resending on any 5xx, 429 and any network error', async () => {
    for (const method of ['GET', 'HEAD']) {
      for (const first of [json(500), json(502), json(503), json(504), json(429), netError('UND_ERR_SOCKET'), netError('ECONNRESET'), netError('ECONNREFUSED')]) {
        assert.strictEqual(await attempts(method, first), 2, method);
      }
    }
  });

  it('nothing is resent on a 4xx other than 429, or on the client timeout', async () => {
    for (const method of ['GET', 'POST']) {
      const timeout = () => { throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }); };
      for (const first of [json(400), json(404), json(409), timeout]) assert.strictEqual(await attempts(method, first), 1);
    }
  });

  it('a POST helper (applyToBounty) inherits it: a 502 is not sent twice', async () => {
    const f = stubFetch([json(502), json(200, { data: { id: 'job-2' } })]);
    try {
      await assert.rejects(() => client().applyToBounty('b1', { serviceId: 's', signature: aSignature(), timestamp: 1 }));
    } finally { f.restore(); }
    assert.strictEqual(f.calls.length, 1);
    assert.strictEqual(f.calls[0].init.method, 'POST');
  });
});
