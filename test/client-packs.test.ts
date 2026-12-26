// Packs through the client, as the seller's program calls them: the addresses, what is sent, what is sent again, and a Junction41 that sells none.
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
const CODE = 'J41-7K2M9QXR';
/** The form of a signature: 65 bytes. */
const SIG = Buffer.alloc(65, 1).toString('base64');
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });

test('each call has its address, and gives what stands in the answer', async () => {
  const one = { code: CODE };
  const { c, asked } = client({ body: { data: one } });
  assert.deepEqual(await c.getOrder(CODE), one);
  assert.deepEqual(await c.getPackOfferText(CODE), one);
  assert.deepEqual(await c.signPackOffer(CODE, SIG), one);
  assert.deepEqual(await c.readyOrder(CODE), one);
  assert.deepEqual(await c.unlockOrder(CODE, 'secret'), one);
  assert.deepEqual(await c.getUsedText(CODE, { used: 3, state: 'open' }), one);
  assert.deepEqual(await c.signUsed(CODE, { used: 3, state: 'open', ts: 1_800_000_000, signature: SIG }), one);
  assert.deepEqual(await c.listMyPlacements(), one);
  assert.deepEqual(await c.addPlacement({ origin: 'https://shop.example', serviceId: 'svc', chatOrigin: 'https://chat.example' }), one);
  assert.deepEqual(await c.changePlacement('pla/ce', { state: 'off' }), one);
  assert.deepEqual(await c.getPlacement('place'), one);
  assert.deepEqual(asked, [
    ['GET', `/v1/orders/${CODE}`], ['GET', `/v1/orders/${CODE}/pack-offer`], ['POST', `/v1/orders/${CODE}/pack-offer`, { signature: SIG }],
    ['POST', `/v1/orders/${CODE}/ready`], ['POST', `/v1/orders/${CODE}/unlock`, { unlockSecret: 'secret' }],
    ['GET', `/v1/orders/${CODE}/used?used=3&state=open`], ['POST', `/v1/orders/${CODE}/used`, { used: 3, state: 'open', ts: 1_800_000_000, signature: SIG }],
    ['GET', '/v1/me/placements'], ['POST', '/v1/me/placements', { origin: 'https://shop.example', serviceId: 'svc', chatOrigin: 'https://chat.example' }],
    ['PATCH', '/v1/me/placements/pla%2Fce', { state: 'off' }], ['GET', '/v1/placements/place'],
  ]);
});

test('your orders come a page at a time', async () => {
  const page = { data: [{ code: CODE }], nextCursor: 'n+1' };
  const { c, asked } = client({ body: page });
  assert.deepEqual(await c.listMyOrders(), page);
  await c.listMyOrders({ state: 'active', cursor: 'n+1', limit: 100 });
  assert.deepEqual(asked.map(([, url]) => url), ['/v1/me/orders', '/v1/me/orders?state=active&cursor=n%2B1&limit=100']);
});

test('a line that broke is tried again: whoever sends the same twice gets the same answer', async () => {
  for (const call of [(c: J41Client) => c.unlockOrder(CODE, 's'), (c: J41Client) => c.readyOrder(CODE), (c: J41Client) => c.signPackOffer(CODE, SIG)]) {
    const { c, asked } = client(refused(503, 'RPC_UNAVAILABLE'), { body: { data: { state: 'active' } } });
    assert.deepEqual(await call(c), { state: 'active' });
    assert.equal(asked.length, 2);
  }
});

test('a no is said at once, and only a 200 begins a pack', async () => {
  for (const [status, code] of [[403, 'WRONG_SECRET'], [409, 'ORDER_NOT_PAID'], [409, 'CANCELLING']] as const) {
    const { c, asked } = client(refused(status, code));
    await assert.rejects(c.unlockOrder(CODE, 's'), (e: any) => e instanceof J41Error && e.code === code);
    assert.equal(asked.length, 1, code);
  }
});

test('a Junction41 that knows no packs is told apart from an order that isn\'t there', async () => {
  const older = client(refused(404, 'NOT_FOUND')).c;
  for (const call of [older.getOrder(CODE), older.listMyOrders(), older.listMyPlacements()]) await assert.rejects(call, (e: any) => e instanceof J41Error && e.code === 'PACKS_NOT_THERE');
  for (const code of ['ORDER_NOT_FOUND', 'NOT_ENABLED', 'PLACEMENT_NOT_FOUND', 'LISTING_NOT_FOUND']) await assert.rejects(client(refused(404, code)).c.getOrder(CODE), (e: any) => e.code === code);
});
