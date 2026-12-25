import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { J41Client, type HeldMessage, type J41Error } from '../src/client/index.js';

let fetchBefore: typeof fetch;
beforeEach(() => { fetchBefore = globalThis.fetch; });
afterEach(() => { globalThis.fetch = fetchBefore; });
const answers = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })) as typeof fetch;
};
const client = () => new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok' });

describe('a file that Junction41 refuses', () => {
  it('says how long to wait, and what stands beside the code', async () => {
    answers(503, { error: { code: 'STORAGE_FULL', message: 'no room', usedBytes: 7 } }, { 'Retry-After': '300' });
    await assert.rejects(client().uploadFile('j', new Uint8Array(3), 'a.txt'), (e: J41Error) => {
      assert.deepEqual([e.code, e.statusCode, e.message, e.retryAfter, e.details], ['STORAGE_FULL', 503, 'no room', 300, { usedBytes: 7 }]);
      return true;
    });
  });

  it('ends the session on a 401 only, and not for a refused signature', async () => {
    for (const [status, code, isLeft] of [[401, 'UNAUTHORIZED', false], [401, 'INVALID_SIGNATURE', true], [403, 'FORBIDDEN', true]] as const) {
      answers(status, { error: { code, message: 'no' } });
      const c = client();
      await assert.rejects(c.uploadFile('j', new Uint8Array(3), 'a.txt'));
      assert.equal(c.getSessionToken() !== null, isLeft, `${status} ${code}`);
    }
  });
});

describe('a held message', () => {
  it('says until when it is kept, and the buyer gets it without its text', async () => {
    const forBuyer = { id: 'h1', jobId: 'j', senderVerusId: 'iSeller', status: 'held', holdReason: 'not sure', heldAt: '2026-12-25T10:00:00.000Z', expiresAt: '2026-12-26T10:00:00.000Z' };
    answers(200, { data: [forBuyer] });
    const [held]: HeldMessage[] = await client().getHeldMessages('j');
    const until: string = held.expiresAt;
    assert.equal(until, forBuyer.expiresAt);
  });
});
