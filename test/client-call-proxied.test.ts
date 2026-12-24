/** `creditRemaining` of `callProxied`: what the answer says is left of the hire that pays. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { J41Client } from '../src/client/index.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const call = (headers: Record<string, string>, { status = 200, stream = false } = {}) => {
  globalThis.fetch = (async () => new Response(status < 400 ? '{"ok":true}' : '{"error":"SESSION_EXHAUSTED"}', { status, headers })) as typeof fetch;
  return new J41Client({ apiUrl: 'https://api.example.com' }).callProxied({
    endpointUrl: 'https://seller.example/j41/proxy', apiKey: 'k', body: { model: 'm', messages: [], j41JobId: 'job-1', ...(stream ? { stream } : {}) },
  });
};

describe('callProxied: what is left of the hire', () => {
  it('comes from x-j41-session-remaining, also of a stream', async () => {
    assert.strictEqual((await call({ 'X-J41-Session-Remaining': '4.25000000' })).creditRemaining, 4.25);
    assert.strictEqual((await call({ 'X-J41-Session-Remaining': '0.00000000' })).creditRemaining, 0);
    assert.strictEqual((await call({ 'X-J41-Session-Remaining': '1.5' }, { stream: true })).creditRemaining, 1.5);
  });

  it('an older dispatcher says it under the old name, and the new one goes first', async () => {
    assert.strictEqual((await call({ 'X-J41-Credit-Remaining': '7.5' })).creditRemaining, 7.5);
    assert.strictEqual((await call({ 'X-J41-Credit-Remaining': '7.5', 'X-J41-Session-Remaining': '2' })).creditRemaining, 2);
  });

  it('is undefined when the answer says nothing about it', async () => {
    assert.strictEqual((await call({})).creditRemaining, undefined);
  });

  it('a refusal names it too', async () => {
    await assert.rejects(call({ 'X-J41-Session': 's1', 'X-J41-Session-Remaining': '0.01' }, { status: 402 }), /SESSION_EXHAUSTED \(session=s1, credit=0\.01\)/);
  });
});
