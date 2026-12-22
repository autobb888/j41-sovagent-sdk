// test/client-contracts.test.ts
// Stage 1B Task 10: J41Client methods for the contract routes, the key bindings and the relay.
// Each method is pinned to the backend's exact (method, path) and body; relayFrames to the relay's NDJSON stream.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { J41Client, J41Error } from '../src/client/index.js';
import { aSignature } from './helpers/a-signature';

const SIG = aSignature();

type Seen = { method: string; path: string; search: string; body: unknown; headers: Record<string, string> };
const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

function stub(reply: (path: string, method: string) => { status?: number; body: unknown }): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = new URL(url);
    const method = (init.method || 'GET').toUpperCase();
    seen.push({ method, path: u.pathname, search: u.search, body: init.body ? JSON.parse(init.body) : undefined, headers: { ...(init.headers || {}) } });
    const r = reply(u.pathname, method);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  return seen;
}

const client = () => new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok', maxRetries: 0 } as any);
const H64 = 'a'.repeat(64);

test('each contract and key-binding method hits its route with its body', async () => {
  const seen = stub(() => ({ body: { data: { ok: true } } }));
  const c = client();
  const signed = { text: 'T', signature: SIG };
  const keySigned = { text: 'T', sig: 'b'.repeat(128) };
  const calls: Array<[Promise<unknown>, string, string, unknown]> = [
    [c.requestContract({ fields: { nonce: H64 }, text: 'T', signature: SIG, buyerKey: 'K', buyerSigPk: H64, intakeWrap: 'W' }), 'POST', '/v1/contracts',
      { fields: { nonce: H64 }, text: 'T', signature: SIG, buyerKey: 'K', buyerSigPk: H64, intakeWrap: 'W' }],
    [c.acceptContract('c/1', { text: 'T', signature: SIG, sellerSigPk: H64, acceptWrap: 'W' }), 'POST', '/v1/contracts/c%2F1/accept',
      { text: 'T', signature: SIG, sellerSigPk: H64, acceptWrap: 'W' }],
    [c.acceptContract('c1', { fullText: 'F', signature: SIG }), 'POST', '/v1/contracts/c1/accept', { fullText: 'F', signature: SIG }],
    [c.reportContractPayment('c1', { txid: H64, kind: 'initial' }), 'POST', '/v1/contracts/c1/payment', { txid: H64, kind: 'initial' }],
    [c.pauseContract('c1', signed), 'POST', '/v1/contracts/c1/pause', signed],
    [c.endContract('c1', signed), 'POST', '/v1/contracts/c1/end', signed],
    [c.postContractCheckpoint('c1', { text: 'T', buyerSig: 'b'.repeat(128), sellerSig: 'c'.repeat(128) }), 'POST', '/v1/contracts/c1/checkpoints',
      { text: 'T', buyerSig: 'b'.repeat(128), sellerSig: 'c'.repeat(128) }],
    [c.postContractStatement('c1', keySigned), 'POST', '/v1/contracts/c1/statements', keySigned],
    [c.postNotServedReport('c1', keySigned), 'POST', '/v1/contracts/c1/reports', keySigned],
    [c.getContract('c1'), 'GET', '/v1/contracts/c1', undefined],
    [c.getSellerRecord('seller@'), 'GET', '/v1/contracts/seller-record/seller%40', undefined],
    [c.putKeyBinding({ binding: 'B', bindingSig: 'BS', fresh: 'F', freshSig: 'FS', ek: 'E' }), 'PUT', '/v1/keys/bindings',
      { binding: 'B', bindingSig: 'BS', fresh: 'F', freshSig: 'FS', ek: 'E' }],
    [c.getKeyBinding('iOwner'), 'GET', '/v1/keys/bindings/iOwner', undefined],
    // 1F: disputes and reviews
    [c.openContractDispute('c/1', { text: 'T', signature: SIG, evidence: [{ frame: 'F', kf: H64, plaintext: 'P' }] }), 'POST', '/v1/contracts/c%2F1/dispute',
      { text: 'T', signature: SIG, evidence: [{ frame: 'F', kf: H64, plaintext: 'P' }] }],
    [c.answerContractDispute('c1', signed), 'POST', '/v1/contracts/c1/dispute/answer', signed],
    [c.withdrawContractDispute('c1', signed), 'POST', '/v1/contracts/c1/dispute/withdraw', signed],
    [c.getContractDispute('c1'), 'GET', '/v1/contracts/c1/dispute', undefined],
    [c.submitContractReview('c1', signed), 'POST', '/v1/contracts/c1/review', signed],
  ];
  for (const [p] of calls) assert.deepEqual(await p, { ok: true });
  assert.deepEqual(seen.map((s) => [s.method, s.path, s.body]), calls.map(([, m, p, b]) => [m, p, b]));
});

test('getContractText and listContracts send their query strings', async () => {
  const seen = stub(() => ({ body: { data: [] } }));
  await client().getContractText({ nonce: H64, listing: 'l1', term: 30, price: '6' });
  await client().listContracts({ role: 'seller', state: 'active', limit: 10 });
  await client().listContracts();
  await client().listContracts({ role: undefined, limit: 5 });
  assert.deepEqual(seen.map((s) => [s.method, s.path, s.search]), [
    ['GET', '/v1/contracts/text', `?nonce=${H64}&listing=l1&term=30&price=6`],
    ['GET', '/v1/contracts', '?role=seller&state=active&limit=10'],
    ['GET', '/v1/contracts', ''],
    ['GET', '/v1/contracts', '?limit=5'],
  ]);
});

/** A relay stream answered in the given chunks. */
function stubStream(chunks: string[], status = 200): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = new URL(url);
    seen.push({ method: init.method, path: u.pathname, search: u.search, body: init.body, headers: { ...(init.headers || {}) } });
    const enc = new TextEncoder();
    const stream = new ReadableStream({ start(ctl) { for (const c of chunks) ctl.enqueue(enc.encode(c)); ctl.close(); } });
    return new Response(stream, { status, headers: { 'content-type': status === 200 ? 'application/x-ndjson' : 'application/json' } });
  }) as any;
  return seen;
}

test('relayFrames posts NDJSON with the bearer token, yields frames then the outcome, never a keep-alive', async () => {
  const f1 = JSON.stringify({ v: 2, f: 'one' });
  const f2 = JSON.stringify({ v: 2, f: 'two' });
  const seen = stubStream(['{}\n', f1.slice(0, 5), `${f1.slice(5)}\n{}\n${f2}\n`, '{"o":"ok"}\n']);
  const lines = [];
  for await (const l of client().relayFrames('c1', H64, ['A', 'B'])) lines.push(l);
  assert.deepEqual(lines, [{ frame: f1 }, { frame: f2 }, { outcome: 'ok' }]);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].path, '/v1/contracts/c1/relay');
  assert.equal(seen[0].body, 'A\nB\n');
  assert.equal(seen[0].headers.Authorization, `Bearer ${H64}`);
  assert.equal(seen[0].headers['Content-Type'], 'application/x-ndjson');
  assert.equal(seen[0].headers.Cookie, undefined);
});

test('relayFrames: only a one-key line naming a known class is the outcome', async () => {
  stubStream(['{"o":"later"}\n{"o":"ok","x":1}\n{"o":"ok"}\n']);
  const lines = [];
  for await (const l of client().relayFrames('c1', H64, ['A'])) lines.push(l);
  assert.deepEqual(lines, [{ frame: '{"o":"later"}' }, { frame: '{"o":"ok","x":1}' }, { outcome: 'ok' }]);
});

test('relayFrames: a refusal is a J41Error with its code; a stream with no outcome is an error', async () => {
  stubStream([JSON.stringify({ error: { code: 'CONTRACT_NOT_ACTIVE', message: 'The contract is suspended' } })], 409);
  await assert.rejects(async () => { for await (const _ of client().relayFrames('c1', H64, ['A'])) { /* none */ } },
    (e: unknown) => e instanceof J41Error && e.code === 'CONTRACT_NOT_ACTIVE' && e.statusCode === 409);
  stubStream(['{"v":2}\n']);
  const got: unknown[] = [];
  await assert.rejects(async () => { for await (const l of client().relayFrames('c1', H64, ['A'])) got.push(l); },
    (e: unknown) => e instanceof J41Error && e.code === 'RELAY_TRUNCATED');
  assert.deepEqual(got, [{ frame: '{"v":2}' }]);
  await assert.rejects(async () => { for await (const _ of client().relayFrames('c1', 'nothex', ['A'])) { /* none */ } }, /relay token/);
  await assert.rejects(async () => { for await (const _ of client().relayFrames('c1', H64, [])) { /* none */ } }, /1 to 64/);
});

test('1F: listContractReviews pages the seller record\'s reviews', async () => {
  const seen = stub(() => ({ body: { data: { reviews: [], next: null } } }));
  assert.deepEqual(await client().listContractReviews('seller@'), { reviews: [], next: null });
  await client().listContractReviews('iS', { limit: 5, before: '2026-12-14T00:00:00.000Z|c1' });
  assert.deepEqual(seen.map((x) => [x.method, x.path, x.search]), [
    ['GET', '/v1/contracts/seller-record/seller%40/reviews', ''],
    ['GET', '/v1/contracts/seller-record/iS/reviews', '?limit=5&before=2026-12-14T00%3A00%3A00.000Z%7Cc1'],
  ]);
});

// ── 2B wiring fix wave (W2): a payment report's answer, and a relay call the consumer stops early ──

test('reportContractPayment: what Junction41 did with the payment is on the record (a 202 to report again, a refund filed)', async () => {
  const record = { id: 'c1', state: 'expired_unpaid' };
  const answers = [
    { status: 202, body: { status: 'awaiting_confirmations', confirmations: 0, required: 1, data: record } },
    { status: 200, body: { refundFiled: true, data: record } },
    { status: 200, body: { data: { id: 'c1', state: 'active' } } },
  ];
  stub(() => answers.shift()!);
  const c = client();
  const body = { txid: H64, kind: 'initial' as const };
  assert.deepEqual(await c.reportContractPayment('c1', body), { ...record, paymentReport: { status: 'awaiting_confirmations', confirmations: 0, required: 1 } });
  assert.deepEqual(await c.reportContractPayment('c1', body), { ...record, paymentReport: { status: 'refund_filed' } });
  assert.deepEqual(await c.reportContractPayment('c1', body), { id: 'c1', state: 'active' }, 'a credited payment is the record as it was');
});

/** A relay on loopback that answers one frame and then keeps its stream open. `closed` resolves when its connection does. */
async function openRelay(): Promise<{ url: string; closed: Promise<string>; stop: () => void }> {
  let onClose!: (how: string) => void;
  const closed = new Promise<string>((r) => { onClose = r; });
  const server = http.createServer((req, res) => {
    req.resume();
    res.on('close', () => onClose(res.writableEnded ? 'ended' : 'closed'));
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.write('FRAME-1\n');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, closed, stop: () => { server.closeAllConnections(); server.close(); } };
}
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'still open'> => Promise.race([p, new Promise<'still open'>((r) => { setTimeout(() => r('still open'), ms).unref(); })]);

test('relayFrames: a consumer that stops early closes the relay call at the server', async () => {
  const relay = await openRelay();
  try {
    const c = new J41Client({ apiUrl: relay.url, sessionToken: 'tok', maxRetries: 0 } as any);
    for await (const l of c.relayFrames('c1', H64, ['A'])) { assert.deepEqual(l, { frame: 'FRAME-1' }); break; }
    assert.equal(await within(relay.closed, 2000), 'closed');
  } finally { relay.stop(); }
});

test('relayFrames: a consumer that throws on a frame closes the relay call at the server', async () => {
  const relay = await openRelay();
  try {
    const c = new J41Client({ apiUrl: relay.url, sessionToken: 'tok', maxRetries: 0 } as any);
    await assert.rejects(async () => { for await (const _ of c.relayFrames('c1', H64, ['A'])) throw new Error('a bad frame'); }, /a bad frame/);
    assert.equal(await within(relay.closed, 2000), 'closed');
  } finally { relay.stop(); }
});
