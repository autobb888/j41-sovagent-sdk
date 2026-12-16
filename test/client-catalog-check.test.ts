// checkMyDatasetCatalog: the bytes go out as they are, and the whole call, with its resends, has one time limit, because
// the seller's program waits for it before it publishes.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error } from '../src/client/index.js';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
const OK: Answer = { body: { data: { ok: true } } };
/** Answers in turn, the last one again and again. `null` never answers, until the request is given up. */
function stub(...answers: Array<Answer | null>) {
  const seen: Array<{ url: string; init: any }> = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const a = answers[Math.min(seen.length, answers.length - 1)];
    seen.push({ url, init });
    if (a === null) {
      return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json', ...a.headers } });
  }) as any;
  return seen;
}
/** Without real waits between two tries; `waits` has what they would have been. */
function client(config: object = {}) {
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok', ...config });
  const waits: number[] = [];
  (c as any).sleep = async (ms: number) => { waits.push(ms); };
  return { c, waits };
}

test('the catalog goes out byte for byte, and the answer comes back as it is', async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d, 0x0a, 0xff]); // no JSON, not even UTF-8
  const refusals = [{ code: 'EDITION_LOWERED', datasetId: 'a', edition: 2, useEdition: 6, message: 'm' }];
  const seen = stub({ body: { data: { ok: false, refusals } } });
  assert.deepEqual(await client().c.checkMyDatasetCatalog(bytes), { ok: false, refusals });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://api.example.test/v1/me/datasets/catalog/check');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['Content-Type'], 'application/octet-stream');
  assert.equal(seen[0].init.headers.Cookie, 'verus_session=tok');
  assert.deepEqual(new Uint8Array(await new Response(seen[0].init.body).arrayBuffer()), bytes);
});

test('it only asks, so it is sent again after a 502, and a Junction41 without it is a 404', async () => {
  const seen = stub({ status: 502, body: {} }, OK);
  assert.deepEqual(await client().c.checkMyDatasetCatalog(new Uint8Array(2)), { ok: true });
  assert.equal(seen.length, 2);
  stub({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Endpoint not found' } } });
  await assert.rejects(client().c.checkMyDatasetCatalog(new Uint8Array(2)), (e: any) => e instanceof J41Error && e.statusCode === 404);
});

test('an expired session is renewed once, as for any other call', async () => {
  const seen = stub({ status: 401, body: { error: { code: 'UNAUTHORIZED' } } }, OK);
  let logins = 0;
  const { c } = client({ onSessionExpired: async () => { logins += 1; } });
  assert.deepEqual(await c.checkMyDatasetCatalog(new Uint8Array(2)), { ok: true });
  assert.deepEqual([seen.length, logins], [2, 1]);
});

test('no answer: given up when its time is over, and not sent again', async () => {
  const seen = stub(null);
  const start = Date.now();
  await assert.rejects(client().c.checkMyDatasetCatalog(new Uint8Array(2), { timeoutMs: 60 }), (e: any) => e instanceof J41Error && e.code === 'TIMEOUT');
  assert.equal(seen.length, 1);
  assert.ok(Date.now() - start < 2000);
});

test('a wait that would end after the time limit is not begun: the refusal is thrown at once', async () => {
  for (const timeoutMs of [20_000, undefined]) { // without one: the client's own 30 s
    const seen = stub({ status: 429, headers: { 'retry-after': '40' }, body: { error: { code: 'RATE_LIMITED' } } }, OK);
    const { c, waits } = client();
    await assert.rejects(c.checkMyDatasetCatalog(new Uint8Array(2), { timeoutMs }), (e: any) => e instanceof J41Error && e.statusCode === 429);
    assert.deepEqual([seen.length, waits], [1, []]);
  }
  // Without a limit of its own a call still waits as it always did.
  const seen = stub({ status: 429, headers: { 'retry-after': '40' }, body: { error: { code: 'RATE_LIMITED' } } }, { body: { data: { count: 1 } } });
  const { c, waits } = client();
  await c.getMyDatasetCatalog();
  assert.deepEqual([seen.length, waits], [2, [40_000]]);
});
