// "Data wanted" through the client: the addresses, what is sent, what a day allows, and a Junction41 that has none of it yet.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error } from '../src/client/index.js';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
/** Answers in turn, the last one again and again. `asked` has each request as [method, address, body]. */
function client(...answers: Answer[]) {
  const asked: unknown[][] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const a = answers[Math.min(asked.length, answers.length - 1)];
    asked.push([init.method, url.replace('https://api.example.test', ''), ...(init.body ? [JSON.parse(init.body)] : [])]);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json', ...a.headers } });
  }) as any;
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return { c, asked };
}
const CARD = { topic: 'Tides', country: 'NL', columns: [{ name: 'port', type: 'string' as const }], maxPrice: '0.01', rows: 100 };
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });

test('each call has its address, and gives what stands in the answer', async () => {
  const page = { id: 'c1', topic: 'Tides', offers: [], you: null };
  const { c, asked } = client({ body: { data: page } });
  assert.deepEqual(await c.getWanted('c/1'), page);
  assert.deepEqual(await c.postWanted(CARD), page);
  assert.deepEqual(await c.meTooWanted('c1'), page);
  assert.deepEqual(await c.answerWanted('c1', 'tides-2026'), page);
  assert.equal(await c.leaveWanted('c1'), undefined);
  assert.equal(await c.takeBackWantedAnswer('c1', 'tides-2026'), undefined);
  assert.equal(await c.reportWanted('c1', 'advertising'), undefined);
  assert.equal(await c.reportWanted('c1', 'dishonest', { seller: 'iSeller', datasetId: 'tides-2026' }), undefined);
  assert.deepEqual(asked, [
    ['GET', '/v1/wanted/c%2F1'], ['POST', '/v1/wanted', CARD], ['POST', '/v1/wanted/c1/me-too'], ['POST', '/v1/wanted/c1/answers', { datasetId: 'tides-2026' }],
    ['DELETE', '/v1/wanted/c1/me-too'], ['DELETE', '/v1/wanted/c1/answers/tides-2026'],
    ['POST', '/v1/wanted/c1/report', { reason: 'advertising' }], ['POST', '/v1/wanted/c1/report', { reason: 'dishonest', seller: 'iSeller', datasetId: 'tides-2026' }],
  ]);
});

test('the lists come a page at a time', async () => {
  const list = { data: [{ id: 'c1' }], nextCursor: 'n+1' };
  const { c, asked } = client({ body: list });
  assert.deepEqual(await c.listWanted(), list);
  await c.listWanted({ q: 'e bikes', country: 'DE', sort: 'asked', cursor: 'n+1', limit: 5 });
  assert.deepEqual(await c.myWanted({ limit: 5 }), list);
  assert.deepEqual(asked.map(([, url]) => url), ['/v1/wanted', '/v1/wanted?q=e+bikes&country=DE&sort=asked&cursor=n%2B1&limit=5', '/v1/me/wanted?limit=5']);
});

test('all a day allows is told at once; a server that is busy is asked again', async () => {
  for (const code of ['CARDS_TODAY', 'JOINS_TODAY', 'ANSWERS_TODAY']) {
    const { c, asked } = client({ ...refused(429, code), headers: { 'retry-after': '30000' } });
    await assert.rejects(c.postWanted(CARD), (e: any) => e instanceof J41Error && e.code === code && e.retryAfter === 30000);
    assert.equal(asked.length, 1, code);
  }
  // The same card, "me too" or answer twice is one, so these can be sent again.
  const { c, asked } = client(refused(502, 'BAD_GATEWAY'), refused(429, 'RATE_LIMITED'), { body: { data: { id: 'c1' } } });
  assert.deepEqual(await c.postWanted(CARD), { id: 'c1' });
  assert.equal(asked.length, 3);
});

test('an older Junction41 has no wanted cards, and a card that is gone is told apart from that', async () => {
  const older = client(refused(404, 'NOT_FOUND'));
  for (const call of [() => older.c.listWanted(), () => older.c.postWanted(CARD), () => older.c.leaveWanted('c1')]) {
    await assert.rejects(call(), (e: any) => e instanceof J41Error && e.statusCode === 404 && e.code === 'WANTED_NOT_THERE' && e.message === 'This server has no wanted cards yet.');
  }
  for (const code of ['CARD_NOT_FOUND', 'DATASET_NOT_FOUND', 'ANSWER_NOT_FOUND']) {
    await assert.rejects(client(refused(404, code)).c.answerWanted('c1', 'x'), (e: any) => e.code === code && e.message === 'm');
  }
});
