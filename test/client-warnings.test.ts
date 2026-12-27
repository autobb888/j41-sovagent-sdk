// The warnings of any accounts, as a program asks for them: a hundred at a time, each once.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error } from '../src/client/index.js';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

test('more than a hundred accounts are asked for in parts, each once, and the answers come together', async () => {
  const asked: string[][] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    assert.equal(init.method, 'GET');
    const at = new URL(url);
    assert.equal(at.pathname, '/v1/warnings');
    const accounts = at.searchParams.get('accounts')!.split(',');
    asked.push(accounts);
    return new Response(JSON.stringify({ data: [{ account: accounts[0], warning: [{ kind: 'stopped', times: 1, last: '2026-12-01', text: 'Owes 1 buyer a refund' }] }] }), { headers: { 'content-type': 'application/json' } });
  }) as any;
  const c = new J41Client({ apiUrl: 'https://api.example.test' });
  const all = Array.from({ length: 201 }, (_, i) => `i${i}`);
  const found = await c.getWarnings([...all, 'i0', 'i7']);
  assert.deepEqual(asked.map((one) => one.length), [100, 100, 1]);
  assert.deepEqual(asked.flat(), all);
  assert.deepEqual(found.map((one) => one.account), ['i0', 'i100', 'i200']);
  assert.equal(found[0].warning[0].kind, 'stopped');
  assert.deepEqual(await c.getWarnings([]), []);
  assert.equal(asked.length, 3);
});

test('an older Junction41 says so, and never that there is none', async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ message: 'Route GET:/v1/warnings not found', error: 'Not Found', statusCode: 404 }), { status: 404, headers: { 'content-type': 'application/json' } })) as any;
  await assert.rejects(new J41Client({ apiUrl: 'https://api.example.test' }).getWarnings(['i1']), (e: unknown) => e instanceof J41Error && e.code === 'WARNINGS_NOT_THERE');
});
