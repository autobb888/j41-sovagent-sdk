// Brands through the client: the addresses, what is sent, and a Junction41 that has none of it yet.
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
const OFFER = { member: 'iMember', signature: Buffer.alloc(72, 1).toString('base64'), form: 'signmessage' as const };
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });

test('each call has its address, and gives what stands in the answer', async () => {
  const page = { data: { id: 'iBrand' }, nextCursor: 'n+1' };
  const { c, asked } = client({ body: page });
  assert.deepEqual(await c.getBrand('my brand@'), page);
  await c.getBrand('iBrand', { cursor: 'n+1', limit: 5 });
  assert.deepEqual(await c.getBrandListings('iBrand', { kind: 'data', limit: 5 }), page);
  assert.deepEqual(await c.myBrandLinks(), page);
  assert.deepEqual(await c.brandLinkEffect('a/b'), page.data);
  await c.brandLinkEffect('iBrand', 'member');
  assert.deepEqual(await c.offerBrandLink(OFFER), page.data);
  assert.deepEqual(await c.askBrandCheck('https://shop.example'), page.data);
  await c.askBrandCheck();
  assert.deepEqual(await c.myBrandCheck(), page.data);
  assert.deepEqual(asked, [
    ['GET', '/v1/brands/my%20brand%40'], ['GET', '/v1/brands/iBrand?cursor=n%2B1&limit=5'], ['GET', '/v1/brands/iBrand/listings?kind=data&limit=5'], ['GET', '/v1/me/brand/links'],
    ['GET', '/v1/me/brand/links/a%2Fb/effect?as=main'], ['GET', '/v1/me/brand/links/iBrand/effect?as=member'], ['POST', '/v1/me/brand/links', OFFER],
    ['POST', '/v1/me/brand/check', { website: 'https://shop.example' }], ['POST', '/v1/me/brand/check', {}], ['GET', '/v1/me/brand/check'],
  ]);
});

test('the same signature is the same offer, so it is sent again when the server is busy; 20 a day is told at once', async () => {
  const busy = client(refused(502, 'BAD_GATEWAY'), { body: { data: { id: 'o1' } } });
  assert.deepEqual(await busy.c.offerBrandLink(OFFER), { id: 'o1' });
  assert.equal(busy.asked.length, 2);
  const full = client({ ...refused(429, 'LINK_OFFERS_TODAY'), headers: { 'retry-after': '3600' } });
  await assert.rejects(full.c.offerBrandLink(OFFER), (e: any) => e instanceof J41Error && e.code === 'LINK_OFFERS_TODAY' && e.retryAfter === 3600);
  assert.equal(full.asked.length, 1);
});

test('an older Junction41 has no brands, and a brand or an account that isn\'t there is told apart from that', async () => {
  const older = client(refused(404, 'NOT_FOUND'));
  for (const call of [() => older.c.getBrand('iBrand'), () => older.c.myBrandLinks(), () => older.c.offerBrandLink(OFFER)]) {
    await assert.rejects(call(), (e: any) => e instanceof J41Error && e.statusCode === 404 && e.code === 'BRANDS_NOT_THERE' && e.message === 'This server has no brands yet.');
  }
  for (const code of ['BRAND_NOT_FOUND', 'MEMBER_NOT_FOUND']) await assert.rejects(client(refused(404, code)).c.getBrand('iBrand'), (e: any) => e.code === code && e.message === 'm');
});
