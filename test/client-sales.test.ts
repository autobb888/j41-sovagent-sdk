// The client of a sale of data, against a local server with real sockets: a large body over a slow line, a refusal that
// can't be taken for a success, and what is sent again and what isn't.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSocketServer, type AddressInfo, type Socket } from 'node:net';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HIRE_DECLINE_REASONS, J41Client, J41Error, SALE_DECLINE_REASONS, type Job, type SaleStage } from '../src/client/index.js';
import { MAX_PART_BYTES } from '../src/sovdata/index.js';
import { DELIVERY, DATASETS, JOB, ORDER, PRICE } from './fixtures/sale-answers.js';
import { aSignature } from './helpers/a-signature';

const SIG = aSignature();

const require = createRequire(import.meta.url);
const BYTES = { 'content-type': 'application/octet-stream' };
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ── A server ──

interface Seen { method?: string; url?: string; headers: IncomingMessage['headers']; body: Buffer }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string | number> };
type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void;

const servers: Array<{ close: (done: () => void) => unknown; closeAllConnections: () => void }> = [];
const unhandled: unknown[] = [];
process.on('unhandledRejection', (e) => unhandled.push(e));
afterEach(async () => {
  for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>((r) => s.close(r)); }
  assert.deepEqual(unhandled.splice(0), []);
});

const json = (res: ServerResponse, { status = 200, body = {}, headers = {} }: Reply) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const refusal = (status: number, code: string, more: object = {}, headers: Reply['headers'] = {}): Reply =>
  ({ status, body: { error: { code, message: `${code} in words`, ...more } }, headers });

async function listen(handler: Handler): Promise<{ url: string; requests: () => number }> {
  let n = 0;
  const server = createServer((req, res) => {
    req.on('error', () => {});
    res.on('error', () => {});
    handler(req, res, n++);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests: () => n };
}

/** Reads every request to its end, then answers: in turn, the last answer again and again. */
async function answering(...answers: Reply[]) {
  const seen: Seen[] = [];
  const s = await listen((req, res, n) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      json(res, answers[Math.min(n, answers.length - 1)]);
    });
  });
  return { ...s, seen };
}

/** Says this to every request, whether it is HTTP or not. */
async function saying(answer: string): Promise<string> {
  const open = new Set<Socket>();
  const server = createSocketServer((socket) => {
    open.add(socket);
    socket.on('error', () => {});
    socket.once('data', () => { socket.resume(); socket.write(answer); });
  });
  servers.push({ close: (done) => server.close(done), closeAllConnections: () => open.forEach((socket) => socket.destroy()) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A client that doesn't really wait between two tries; `waits` has what it would have waited. */
function client(url: string, { stallMs = 400, uploadMs = 900_000, ...config }: Record<string, any> = {}) {
  const c = new J41Client({ apiUrl: url, sessionToken: 'tok', ...config });
  const waits: number[] = [];
  Object.assign(c as any, { sleep: async (ms: number) => { waits.push(ms); }, transferStallMs: stallMs, uploadLimitMs: uploadMs });
  return { c, waits };
}

/** The J41Error of a call that must fail. */
async function failed(p: Promise<unknown>): Promise<J41Error & Record<string, any>> {
  try {
    const got = await p;
    assert.fail(`it succeeded: ${inspect(got).slice(0, 200)}`);
  } catch (e) {
    assert.ok(e instanceof J41Error, `not a J41Error: ${inspect(e)}`);
    return e as any;
  }
}
const shown = (e: J41Error) => [e.statusCode, e.code];

/** How many waits of 40 to 60 s the client began, and how many of them nobody has ended: those would hold the process. */
async function longWaits(run: () => Promise<unknown>): Promise<{ begun: number; left: number }> {
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  const running = new Set<unknown>();
  let begun = 0;
  globalThis.setTimeout = ((f: () => void, ms: number) => { const t = set(f, ms); if (ms >= 40_000 && ms <= 60_000) { running.add(t); begun++; } return t; }) as any;
  globalThis.clearTimeout = ((t: any) => { running.delete(t); clear(t); }) as any;
  try { await run(); } finally { Object.assign(globalThis, { setTimeout: set, clearTimeout: clear }); }
  for (const t of running) clear(t as any);
  return { begun, left: running.size };
}

// Every id needs escaping somewhere.
const ID = 'job/1?a=b#c d%é';
const ID_PATH = 'job%2F1%3Fa%3Db%23c%20d%25%C3%A9';
const PART = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const stored = (bytes: Uint8Array = PART, over: object = {}): Reply =>
  ({ status: 201, body: { data: { deliveryNumber: 1, no: 2, bytes: bytes.length, sha256: sha256(bytes), ...over } } });
const put = (c: J41Client, bytes: Uint8Array = PART) => c.putSealedPart(ID, 1, 2, bytes, sha256(bytes));
const QUESTION = { buy: 'rows', where: [{ field: 'genre', op: 'in', value: ['Sci-Fi', '剧情'] }], limit: 100 } as const;
const SEAL = { manifest: { v: 1, job: 'h' } as any, timestamp: 1_765_900_000, signature: SIG };
/** The job as both parties read it, with its sale at this stage. */
const jobAt = (stage: SaleStage, id = ID): Job => ({ ...JOB, id, sale: { ...JOB.sale!, stage } });
const DECLINED = { ...JOB, id: ID, status: 'cancelled', sale: null, declined: { reason: 'no_time', message: 'The seller has no time for this now. Try again later, or look for another seller.', note: 'Ask me again in March.' } } as Job;
const price = (c: J41Client) => c.getDatasetPrice('Orchard & Co.@', 'na/movies', { edition: 3, question: QUESTION as any });

describe('what is sent, and what comes back', () => {
  const CASES: Array<[string, (c: J41Client) => Promise<unknown>, { method: string; url: string; body?: unknown }, Reply, unknown]> = [
    ['getDatasetPrice', price,
      { method: 'POST', url: '/v1/datasets/Orchard%20%26%20Co.%40/na%2Fmovies/price', body: { edition: 3, ...QUESTION } }, { body: { data: PRICE } }, PRICE],
    ['newSaleNumber', (c) => c.newSaleNumber('Orchard & Co.@'),
      { method: 'POST', url: '/v1/datasets/sales', body: { seller: 'Orchard & Co.@' } }, { body: { data: { seller: 'iGo1', sale: 7 } } }, { seller: 'iGo1', sale: 7 }],
    ['clearSealedParts', (c) => c.clearSealedParts(ID, 1), { method: 'DELETE', url: `/v1/jobs/${ID_PATH}/sealed/1` }, { body: { data: { deleted: 3 } } }, { deleted: 3 }],
    ['sealSale', (c) => c.sealSale(ID, SEAL), { method: 'POST', url: `/v1/jobs/${ID_PATH}/seal`, body: SEAL }, { body: { data: jobAt('sealed') } }, jobAt('sealed')],
    ['sealSale again, when the buyer has paid', (c) => c.sealSale(ID, SEAL), { method: 'POST', url: `/v1/jobs/${ID_PATH}/seal`, body: SEAL }, { body: { data: jobAt('released') } }, jobAt('released')],
    ['sealSale again, when the hour to pay is over', (c) => c.sealSale(ID, SEAL), { method: 'POST', url: `/v1/jobs/${ID_PATH}/seal`, body: SEAL }, { body: { data: jobAt('expired') } }, jobAt('expired')],
    ['declineSale', (c) => c.declineSale(ID, { reason: 'edition_gone', note: 'It is older than 8 days.' }),
      { method: 'POST', url: `/v1/jobs/${ID_PATH}/decline`, body: { reason: 'edition_gone', note: 'It is older than 8 days.' } }, { body: { data: jobAt('declined') } }, jobAt('declined')],
    ['declineSale without a note', (c) => c.declineSale(ID, { reason: 'too_large' }),
      { method: 'POST', url: `/v1/jobs/${ID_PATH}/decline`, body: { reason: 'too_large' } }, { body: { data: jobAt('declined') } }, jobAt('declined')],
    ['declineSale because the seller picks', (c) => c.declineSale(ID, { reason: 'invite_only' }),
      { method: 'POST', url: `/v1/jobs/${ID_PATH}/decline`, body: { reason: 'invite_only' } }, { body: { data: jobAt('declined') } }, jobAt('declined')],
    ['declineJob', (c) => c.declineJob(ID, { reason: 'no_time', note: 'Ask me again in March.' }),
      { method: 'POST', url: `/v1/jobs/${ID_PATH}/decline`, body: { reason: 'no_time', note: 'Ask me again in March.' } }, { body: { data: DECLINED } }, DECLINED],
    ['getSealedDelivery', (c) => c.getSealedDelivery(ID), { method: 'GET', url: `/v1/jobs/${ID_PATH}/sealed` }, { body: { data: DELIVERY } }, DELIVERY],
  ];
  for (const [name, call, want, reply, result] of CASES) {
    it(name, async () => {
      const s = await answering(reply);
      assert.deepEqual(await call(client(s.url).c), result);
      assert.equal(s.seen.length, 1);
      const [{ method, url, headers, body }] = s.seen;
      assert.deepEqual([method, url], [want.method, want.url]);
      assert.equal(headers.cookie, 'verus_session=tok');
      if (want.body === undefined) assert.equal(body.length, 0);
      else {
        assert.equal(headers['content-type'], 'application/json');
        assert.deepEqual(JSON.parse(body.toString()), want.body);
      }
    });
  }

  it('putSealedPart: the bytes as they are, their length and their hash', async () => {
    for (const status of [201, 200]) { // new, or there already
      const s = await answering({ ...stored(), status });
      const bytes = Uint8Array.from(PART);
      assert.deepEqual(await put(client(s.url).c, bytes), { deliveryNumber: 1, no: 2, bytes: 1000, sha256: sha256(PART) });
      const [{ method, url, headers, body }] = s.seen;
      assert.deepEqual([s.seen.length, method, url], [1, 'PUT', `/v1/jobs/${ID_PATH}/sealed/1/parts/2`]);
      assert.deepEqual([headers['content-type'], headers['content-length'], headers['transfer-encoding'], headers['x-part-sha256'], headers.cookie],
        ['application/octet-stream', '1000', undefined, sha256(PART), 'verus_session=tok']);
      assert.deepEqual(new Uint8Array(body), PART);
      assert.deepEqual(bytes, PART, 'the caller\'s bytes are untouched');
    }
  });

  it('a view into a larger buffer sends its own bytes only', async () => {
    const s = await answering(stored(PART.subarray(100, 300)));
    await put(client(s.url).c, PART.subarray(100, 300));
    assert.deepEqual(new Uint8Array(s.seen[0].body), PART.slice(100, 300));
  });

  it('without a session there is no cookie', async () => {
    const s = await answering(stored());
    await put(client(s.url, { sessionToken: undefined }).c);
    assert.equal('cookie' in s.seen[0].headers, false);
  });

  it('a question can\'t change the edition that is asked for', async () => {
    const s = await answering({ body: { data: PRICE } });
    await client(s.url).c.getDatasetPrice('s@', 'd', { edition: 3, question: { ...QUESTION, edition: 9 } as any });
    assert.equal(JSON.parse(s.seen[0].body.toString()).edition, 3);
  });
});

// ── Large parts ──

const LARGE = randomBytes(16 * 1024 * 1024 + 48);

describe('with a fetch that is ours', () => { // for what no server can bring about at will
  const real = globalThis.fetch;
  afterEach(() => { globalThis.fetch = real; });

  it('a piece that is asked for after the answer starts no new time limit', async () => {
    let body!: ReadableStream<Uint8Array>;
    globalThis.fetch = (async (_url: string, init: any) => {
      body = init.body;
      return new Response(JSON.stringify(refusal(409, 'PART_EXISTS').body), { status: 409 });
    }) as any;
    assert.equal((await failed(put(client('http://localhost', { stallMs: 60_000 }).c, new Uint8Array(200_000)))).code, 'PART_EXISTS');
    const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const before = timers();
    const reader = body.getReader();
    for (let i = 0; i < 4; i++) await reader.read();
    assert.equal(timers(), before);
  });

  it('after the last byte the answer may take twice as long as the bytes did, also when that is more than 1 Mbit/s needs', async () => {
    const bytes = new Uint8Array(65 * 1024); // two pieces, 0.5 s at 1 Mbit/s
    globalThis.fetch = (async (_url: string, init: any) => {
      const reader = init.body.getReader();
      await reader.read();
      await wait(900);
      await reader.read(); // the last byte, after 0.9 s: the answer has 1 s and 1.8 s from here on
      await Promise.race([wait(2_100), new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)))]);
      return new Response(JSON.stringify(stored(bytes).body));
    }) as any;
    assert.equal((await put(client('http://localhost', { stallMs: 1_000, maxRetries: 1 }).c, bytes)).bytes, bytes.length);
  });

  it('a length that is no number is no length', async () => {
    globalThis.fetch = (async () => new Response(PART, { headers: { ...BYTES, 'content-length': 'many' } })) as any;
    assert.equal((await failed(client('http://localhost').c.getSealedPart(ID, 1, 2))).code, 'RESPONSE_INVALID');
  });
});

describe('a part of 16 MB', () => {
  it('goes up, and down again', async () => {
    assert.ok(LARGE.length <= MAX_PART_BYTES);
    const s = await listen((req, res) => {
      if (req.method === 'GET') { res.writeHead(200, { ...BYTES, 'content-length': LARGE.length }); res.end(LARGE); return; }
      const hash = createHash('sha256');
      let bytes = 0;
      req.on('data', (c) => { bytes += c.length; hash.update(c); });
      req.on('end', () => json(res, { status: 201, body: { data: { deliveryNumber: 1, no: 2, bytes, sha256: hash.digest('hex') } } }));
    });
    const { c } = client(s.url);
    assert.equal((await put(c, LARGE)).bytes, LARGE.length);
    const part = await c.getSealedPart(ID, 1, 2);
    assert.deepEqual([part.from, part.total], [0, LARGE.length]);
    const hash = createHash('sha256');
    let largest = 0;
    for await (const chunk of part.body) { hash.update(chunk); largest = Math.max(largest, chunk.length); }
    assert.equal(hash.digest('hex'), sha256(LARGE));
    assert.ok(largest < 4 * 1024 * 1024, `in pieces, not ${largest} bytes at once`);
  });

  for (const [how, close] of [['reads on', false], ['hangs up', true]] as const) {
    it(`an answer before the body is through, and the server ${how}: the code arrives, not a socket error`, async () => {
      const more = { usedBytes: 2_147_000_000, allowedBytes: 2_147_483_648, neededBytes: 17_000_000, nextFreeAt: '2026-12-17T08:00:00.000Z' };
      const s = await listen((req, res) => {
        req.once('data', () => {
          json(res, refusal(409, 'STORAGE_ALLOWANCE', more, close ? { connection: 'close' } : {}));
          if (!close) req.resume(); else req.pause();
        });
      });
      const { c } = client(s.url);
      for (let i = 0; i < 10; i++) {
        const e = await failed(put(c, LARGE));
        assert.deepEqual([...shown(e), e.message, e.details], [409, 'STORAGE_ALLOWANCE', 'STORAGE_ALLOWANCE in words', more]);
      }
      assert.equal(s.requests(), 10, 'no refusal is sent again');
    });
  }

  it('a server that stops reading: over after the time in which nothing moved, and tried again', async () => {
    const s = await listen((req) => { req.once('data', () => req.pause()); });
    const started = Date.now();
    const e = await failed(put(client(s.url, { stallMs: 300 }).c, LARGE));
    assert.deepEqual(shown(e), [408, 'TIMEOUT']);
    assert.equal(s.requests(), 3);
    assert.ok(Date.now() - started < 8_000, `${Date.now() - started} ms`);
  });

  it('a slow line isn\'t a stalled one, also not while the last bytes are on their way', async () => {
    // Reads 1 MB, rests for a quarter of the limit: the client sees a move every 0.4 s. When it has given its last byte, 8 MB
    // are still in the buffers of the two sockets, which takes 1.6 s, twice the limit, with nothing to be seen.
    const s = await listen((req, res) => {
      let since = 0;
      let total = 0;
      req.on('data', (c: Buffer) => {
        since += c.length; total += c.length;
        if (since >= 1024 * 1024) { since = 0; req.pause(); setTimeout(() => req.resume(), 200); }
      });
      req.on('end', () => json(res, stored(LARGE, { bytes: total })));
    });
    const started = Date.now();
    assert.equal((await put(client(s.url, { stallMs: 800 }).c, LARGE)).bytes, LARGE.length);
    assert.ok(Date.now() - started > 2_400, 'longer than the limit, several times over');
    assert.equal(s.requests(), 1);
  });

  it('a line that takes everything at once may need as long for it as 1 Mbit/s does', async () => {
    // A program in between takes the part in a moment and passes it on slowly: nothing is to be seen for all that time.
    const bytes = LARGE.subarray(0, 125_000); // 1 s at 1 Mbit/s
    const s = await listen((req, res) => { req.resume(); req.on('end', () => setTimeout(() => json(res, stored(bytes)), 900)); });
    const { c } = client(s.url, { stallMs: 100 });
    assert.equal((await put(c, bytes)).bytes, bytes.length);
    assert.equal(s.requests(), 1);
    const silent = await listen((req) => { req.resume(); });
    for (const [length, least] of [[125_000, 1_100], [1_000, 100]]) {
      const began = performance.now();
      assert.deepEqual(shown(await failed(put(client(silent.url, { stallMs: 100, maxRetries: 1 }).c, LARGE.subarray(0, length)))), [408, 'TIMEOUT']);
      const took = performance.now() - began;
      assert.ok(took >= least - 5 && took < least + 900, `${length} bytes: ${took} ms`);
    }
  });

  it('an upload has an end, however well it moves, and isn\'t tried again then', async () => {
    const s = await listen((req) => {
      req.on('data', () => { req.pause(); setTimeout(() => req.resume(), 5); });
    });
    const started = Date.now();
    const e = await failed(put(client(s.url, { stallMs: 10_000, uploadMs: 500 }).c, LARGE));
    assert.deepEqual([...shown(e), s.requests()], [408, 'TIMEOUT', 1]);
    assert.ok(Date.now() - started >= 450 && Date.now() - started < 5_000);
  });

  it('a connection that closes in the middle: sent again from the start', async () => {
    const s = await listen((req, res, n) => {
      const hash = createHash('sha256');
      let bytes = 0;
      req.on('data', (c) => { bytes += c.length; hash.update(c); if (n === 0 && bytes > 1_000_000) req.socket.destroy(); });
      req.on('end', () => json(res, stored(LARGE, { bytes, sha256: hash.digest('hex') })));
    });
    const { c, waits } = client(s.url);
    assert.equal((await put(c, LARGE)).sha256, sha256(LARGE));
    assert.deepEqual([s.requests(), waits.length], [2, 1]);
  });
});

it('the limits are 30 s without a move, 15 minutes for an upload, and at least 15 s for a price', () => {
  const c = new J41Client({ apiUrl: 'http://localhost' }) as any;
  assert.deepEqual([c.transferStallMs, c.uploadLimitMs, c.priceMinMs], [30_000, 15 * 60_000, 15_000]);
});

it('a price waits longer than the client\'s own limit, when that is shorter', async () => {
  const s = await listen((req, res) => { req.resume(); setTimeout(() => json(res, { body: { data: req.url!.endsWith('/price') ? PRICE : { seller: 'i', sale: 1 } } }), 300); });
  const { c } = client(s.url, { timeout: 60 });
  assert.deepEqual(await price(c), PRICE);
  assert.equal((await failed(c.newSaleNumber('s@'))).code, 'TIMEOUT');
  Object.assign(c as any, { priceMinMs: 60 });
  assert.equal((await failed(price(c))).code, 'TIMEOUT');
});

it('a price has the client\'s own limit, when that is longer', async () => {
  const s = await listen((req, res) => { req.resume(); setTimeout(() => json(res, { body: { data: PRICE } }), 200); });
  const { c } = client(s.url, { timeout: 5_000 });
  Object.assign(c as any, { priceMinMs: 50 });
  assert.deepEqual(await price(c), PRICE);
});

// ── Trying again ──

describe('what is sent again, and what isn\'t', () => {
  const part = (c: J41Client) => c.getSealedPart(ID, 1, 2).then(async (p) => { for await (const _ of p.body); });
  const REPEATABLE: Array<[string, (c: J41Client) => Promise<unknown>]> = [
    ['putSealedPart', (c) => put(c)], ['getSealedPart', part], ['getDatasetPrice', price], ['getSealedDelivery', (c) => c.getSealedDelivery(ID)],
    ['sealSale', (c) => c.sealSale(ID, SEAL)], ['declineSale', (c) => c.declineSale(ID, { reason: 'too_large' })], ['declineJob', (c) => c.declineJob(ID, { reason: 'other' })],
  ];
  const ONCE: Array<[string, (c: J41Client) => Promise<unknown>]> = [
    ['newSaleNumber', (c) => c.newSaleNumber('s@')], ['clearSealedParts', (c) => c.clearSealedParts(ID, 1)],
  ];
  const AGAIN: Array<[string, Reply, number[]?]> = [
    ['408', refusal(408, 'PART_TOO_SLOW')],
    ['429 with its time', refusal(429, 'TOO_MANY_TRANSFERS', {}, { 'retry-after': '5' }), [5000, 5000]],
    ['PART_INCOMPLETE', refusal(400, 'PART_INCOMPLETE')],
    ['a gateway\'s page', { status: 502, body: '<html>Bad gateway</html>' }],
    ['a gateway\'s empty answer', { status: 504, body: '' }],
  ];
  const AT_ONCE: Reply[] = [
    refusal(400, 'VALIDATION_ERROR'), refusal(400, 'PART_HASH'), refusal(403, 'FORBIDDEN'), refusal(403, 'SALE_NOT_RELEASED'), refusal(404, 'NOT_FOUND'),
    refusal(409, 'PART_EXISTS'), refusal(409, 'SALE_SEALED'), refusal(410, 'SALE_PARTS_DELETED'), refusal(413, 'PART_TOO_LARGE'), refusal(500, 'INTERNAL_ERROR'),
    refusal(502, 'SELLER_UNREACHABLE'), refusal(503, 'STORAGE_FULL', {}, { 'retry-after': '300' }), refusal(503, 'SELLER_COUNTING', {}, { 'retry-after': '2' }),
    refusal(503, 'SELLER_BUSY', {}, { 'retry-after': '5' }), refusal(429, 'TOO_MANY_QUESTIONS', {}, { 'retry-after': '480' }),
  ];

  for (const [name, call] of REPEATABLE) {
    for (const [what, reply, expected] of AGAIN) {
      it(`${name}: ${what}: three requests in all`, async () => {
        const s = await answering(reply);
        const { c, waits } = client(s.url);
        assert.equal((await failed(call(c))).statusCode, reply.status);
        assert.deepEqual([s.requests(), waits.length], [3, 2]);
        if (expected) assert.deepEqual(waits, expected);
      });
    }

    it(`${name}: a refusal goes to the caller at once, with the server's time`, async () => {
      for (const reply of AT_ONCE) {
        const s = await answering(reply);
        const e = await failed(call(client(s.url).c));
        const { code, message } = (reply.body as any).error;
        const retryAfter = reply.headers!['retry-after'];
        assert.deepEqual([e.statusCode, e.code, e.message, e.retryAfter, s.requests()],
          [reply.status, code, message, retryAfter === undefined ? undefined : Number(retryAfter), 1]);
      }
    });

    it(`${name}: 503 RETRY is sent again once`, async () => {
      const s = await answering(refusal(503, 'RETRY', {}, { 'retry-after': '1' }));
      const { c, waits } = client(s.url);
      assert.deepEqual(shown(await failed(call(c))), [503, 'RETRY']);
      assert.deepEqual([s.requests(), waits], [2, [1000]]);
    });

    it(`${name}: a connection that breaks off before the answer, or in it`, async () => {
      for (const cut of [(res: ServerResponse) => res.socket!.destroy(), (res: ServerResponse) => {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
        res.write('{"data":');
        setTimeout(() => res.socket!.destroy(), 20);
      }]) {
        const s = await listen((req, res) => { req.resume(); req.on('end', () => cut(res)); });
        const inBody = cut.toString().includes('writeHead');
        if (name === 'getSealedPart' && inBody) continue; // its own rules, below
        await assert.rejects(call(client(s.url).c), (e: any) => !(e instanceof J41Error));
        assert.equal(s.requests(), 3);
      }
    });

    if (name !== 'getSealedPart') it(`${name}: an answer that stops in the middle is a timeout`, async () => { // a part: below
      const s = await listen((req, res) => { req.resume(); res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"data":'); });
      const { c } = client(s.url, { timeout: 80, stallMs: 80 });
      Object.assign(c as any, { priceMinMs: 80 });
      assert.deepEqual([shown(await failed(call(c))), s.requests()], [[408, 'TIMEOUT'], 3]);
    });

    it(`${name}: no more than the client's own number of tries`, async () => {
      const s = await answering(refusal(408, 'X'));
      await failed(call(client(s.url, { maxRetries: 1 }).c));
      assert.equal(s.requests(), 1);
    });
  }

  for (const [name, call] of ONCE) {
    it(`${name}: not sent again when it may have arrived`, async () => {
      const s = await listen((req, res) => { req.resume(); req.on('end', () => res.socket!.destroy()); });
      await assert.rejects(call(client(s.url).c));
      assert.equal(s.requests(), 1);
      const t = await answering({ status: 502, body: '' });
      await failed(call(client(t.url).c));
      assert.equal(t.requests(), 1);
    });

    it(`${name}: sent again after a 429, which is said before anything is done`, async () => {
      const s = await answering(refusal(429, 'RATE_LIMITED', {}, { 'retry-after': '3' }), name === 'newSaleNumber' ? { body: { data: { seller: 'i', sale: 4 } } } : { body: { data: { deleted: 0 } } });
      const { c, waits } = client(s.url);
      await call(c);
      assert.deepEqual([s.requests(), waits], [2, [3000]]);
    });
  }

  it('the same body again', async () => {
    const s = await answering(refusal(408, 'X'), { body: { data: jobAt('sealed') } });
    await client(s.url).c.sealSale(ID, SEAL);
    assert.deepEqual(s.seen[0].body, s.seen[1].body);
  });

  it('a session that has ended is renewed once, and the part starts from its first byte', async () => {
    for (const [call, ok] of [[put, stored()], [(c: J41Client) => c.sealSale(ID, SEAL), { body: { data: jobAt('sealed') } }]] as const) {
      const s = await answering(refusal(401, 'UNAUTHORIZED'), ok);
      const { c } = client(s.url);
      let logins = 0;
      c.setOnSessionExpired(async () => { logins++; c.setSessionToken('new'); });
      await call(c);
      assert.equal(logins, 1);
      assert.deepEqual(s.seen.map((r) => r.headers.cookie), ['verus_session=tok', 'verus_session=new']);
      assert.deepEqual(s.seen[0].body, s.seen[1].body);

      const t = await answering(refusal(401, 'UNAUTHORIZED'));
      const again = client(t.url).c;
      again.setOnSessionExpired(async () => { again.setSessionToken('new'); });
      assert.equal((await failed(call(again))).statusCode, 401);
      assert.equal(t.requests(), 2);
      assert.equal(again.getSessionToken(), null);
    }
  });

  it('the download too', async () => {
    const s = await listen((req, res) => {
      if (req.headers.cookie === 'verus_session=new') { res.writeHead(200, { ...BYTES, 'content-length': PART.length }); res.end(PART); } else json(res, refusal(401, 'UNAUTHORIZED'));
    });
    const { c } = client(s.url);
    c.setOnSessionExpired(async () => { c.setSessionToken('new'); });
    assert.deepEqual(await read(await c.getSealedPart(ID, 1, 2)), PART);
    assert.equal(s.requests(), 2);
  });

  it('a signature that is refused ends no session', async () => {
    const s = await answering(refusal(401, 'INVALID_SIGNATURE'));
    const { c } = client(s.url);
    c.setOnSessionExpired(async () => assert.fail('no new login'));
    assert.equal((await failed(c.sealSale(ID, SEAL))).code, 'INVALID_SIGNATURE');
    assert.deepEqual([s.requests(), c.getSessionToken()], [1, 'tok']);
  });
});

it('an upload or a download that is over leaves no time limit running', async () => {
  const s = await partServer();
  const limits = { stallMs: 40_000, uploadMs: 50_000 };
  const down = client(s.url, limits).c;
  const runs: Array<() => Promise<unknown>> = [
    async () => put(client((await answering(stored())).url, limits).c),
    async () => failed(put(client((await answering(refusal(409, 'PART_EXISTS'))).url, limits).c)),
    async () => read(await down.getSealedPart(ID, 1, 2)),
    async () => { for await (const _ of (await down.getSealedPart(ID, 1, 2)).body) break; },
    async () => failed(down.getSealedPart(ID, 1, 2, { from: 1000 })),
  ];
  for (const run of runs) {
    const { begun, left } = await longWaits(run);
    assert.ok(begun > 0);
    assert.equal(left, 0, run.toString());
  }
});

// ── A success is a success ──

describe('anything but the right answer is an error', () => {
  const { delivered, ...wrong } = {
    delivered: stored(),
    'another delivery': stored(PART, { deliveryNumber: 2 }),
    'another part': stored(PART, { no: 1 }),
    'another length': stored(PART, { bytes: 999 }),
    'another hash': stored(PART, { sha256: 'a'.repeat(64) }),
    'no data': { status: 201, body: {} } as Reply,
    'nothing': { status: 201, body: '' } as Reply,
    'null': { status: 200, body: 'null' } as Reply,
    '202': { ...stored(), status: 202 },
    '206': { ...stored(), status: 206 },
  };
  it('putSealedPart: the number, the length and the hash that were sent, with 200 or 201', async () => {
    await put(client((await answering(delivered)).url).c);
    for (const [what, reply] of Object.entries(wrong)) {
      const s = await answering(reply);
      const e = await failed(put(client(s.url).c));
      assert.deepEqual([e.code, e.statusCode, s.requests()], ['RESPONSE_INVALID', reply.status, 1], what);
    }
  });

  const without = (o: object, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
  const CALLS: Array<[string, (c: J41Client) => Promise<unknown>, unknown[]]> = [
    ['getDatasetPrice', price, [{}, null, { ...PRICE, edition: 4 }, { ...PRICE, buy: 'whole' }, { ...PRICE, rows: '2' }, { ...PRICE, rows: -1 }, { ...PRICE, bytes: 1.5 }, { ...PRICE, amount: 0.002 }, { ...PRICE, fee: 0.0001 }, { ...PRICE, fee: undefined },
      ...['editionSha256', 'price', 'amount', 'currency', 'questionHash'].map((k) => without(PRICE, k))]],
    ['newSaleNumber', (c) => c.newSaleNumber('s@'), [{}, { seller: 'i' }, { sale: 1 }, { seller: 'i', sale: '1' }, { seller: 'i', sale: 0 }, { seller: 'i', sale: 1.5 }]],
    ['clearSealedParts', (c) => c.clearSealedParts(ID, 1), [{}, { deleted: true }]],
    ['getSealedDelivery', (c) => c.getSealedDelivery(ID), [{}, ...['deliveryNumber', 'manifest', 'manifestHash', 'signature', 'signedAt', 'parts', 'releasedAt', 'partsExpireAt'].map((k) => without(DELIVERY, k)),
      { ...DELIVERY, manifest: 'x' }, { ...DELIVERY, parts: {} }, ...['no', 'bytes', 'sha256'].map((k) => ({ ...DELIVERY, parts: [DELIVERY.parts[0], without(DELIVERY.parts[0], k)] })), { ...DELIVERY, parts: [null] }]],
    ['sealSale', (c) => c.sealSale(ID, SEAL), [null, 'ok', [], {}, jobAt('sealed', 'job-open'), without(jobAt('sealed'), 'id'), without(jobAt('sealed'), 'sale'), { ...jobAt('sealed'), sale: null },
      { ...jobAt('sealed'), sale: {} }, ...(['hired', 'declined', 'unanswered', 'closed'] as const).map((stage) => jobAt(stage))]],
    ['declineSale', (c) => c.declineSale(ID, { reason: 'too_large' }), [null, true, {}, jobAt('declined', 'job-open'), without(jobAt('declined'), 'id'), { ...jobAt('declined'), sale: null },
      ...(['hired', 'sealed', 'released', 'unanswered', 'expired', 'closed'] as const).map((stage) => jobAt(stage))]],
    ['declineJob', (c) => c.declineJob(ID, { reason: 'no_time' }), [null, {}, { ...DECLINED, id: 'job-open' }, { ...DECLINED, status: 'requested' }]],
  ];
  for (const [name, call, forms] of CALLS) {
    it(`${name}: an answer of another form`, async () => {
      for (const data of forms) {
        const s = await answering({ body: { data } });
        const e = await failed(call(client(s.url).c));
        assert.deepEqual([shown(e), s.requests()], [[200, 'RESPONSE_INVALID'], 1], JSON.stringify(data));
        assert.match(e.message, /^Junction41's answer to .+ couldn't be read \(HTTP 200\)$/);
      }
    });
  }

  const EVERY: Array<[string, (c: J41Client) => Promise<unknown>]> = [...CALLS.map(([n, c]) => [n, c] as [string, typeof c]), ['putSealedPart', (c) => put(c)], ['getSealedPart', (c) => c.getSealedPart(ID, 1, 2)]];
  for (const [name, call] of EVERY) {
    it(`${name}: a redirect isn't followed, a page isn't an answer, and an error with 200 is an error`, async () => {
      const s = await listen((req, res) => {
        req.resume();
        if (req.url === '/elsewhere') return json(res, { body: { data: {} } });
        req.on('end', () => { res.writeHead(307, { location: '/elsewhere' }); res.end(); });
      });
      assert.equal((await failed(call(client(s.url).c))).statusCode, 307);
      assert.equal(s.requests(), 1);

      if (name !== 'getSealedPart') {
        const page = await answering({ body: '<html>Junction41</html>' });
        assert.deepEqual([shown(await failed(call(client(page.url).c))), page.requests()], [[200, 'PARSE_ERROR'], 1]);
        const inside = await answering({ body: { data: { deleted: 1 }, error: { code: 'SALE_CLOSED', message: 'This sale is over.' } } });
        const e = await failed(call(client(inside.url).c));
        assert.deepEqual([...shown(e), e.message], [200, 'SALE_CLOSED', 'This sale is over.']);
      }
      const other = await answering({ status: 204, body: '' });
      assert.equal((await failed(call(client(other.url).c))).statusCode, 204);
    });
  }

  it('all other calls take what they took before', async () => {
    const both = await answering({ body: { data: JOB, error: { code: 'X' } } });
    assert.deepEqual(await client(both.url).c.getJob(ID), JOB);
    const moved = await listen((req, res) => { if (req.url === '/new') json(res, { body: { data: JOB } }); else { res.writeHead(302, { location: '/new' }); res.end(); } });
    assert.deepEqual(await client(moved.url).c.getJob(ID), JOB);
    const cut = await listen((_req, res) => { res.writeHead(200); res.write('{"data":'); setTimeout(() => res.socket!.destroy(), 20); });
    assert.deepEqual([shown(await failed(client(cut.url).c.getJob(ID))), cut.requests()], [[200, 'PARSE_ERROR'], 1]);
  });

  it('an answer has a largest size, announced or not', async () => {
    process.env.J41_MAX_RESPONSE_BYTES = '100';
    try {
      for (const headers of [{ 'content-length': 200 }, {}]) {
        const s = await listen((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, headers); res.end(`"${'x'.repeat(198)}"`); }); });
        for (const call of [(c: J41Client) => c.getJob(ID), price, put]) assert.deepEqual(shown(await failed(call(client(s.url).c))), [200, 'RESPONSE_TOO_LARGE']);
      }
    } finally { delete process.env.J41_MAX_RESPONSE_BYTES; }
  });

  it('a refusal that isn\'t from Junction41 still has its status', async () => {
    const s = await answering({ status: 413, body: '<html>Too large</html>' });
    assert.deepEqual(shown(await failed(put(client(s.url).c))), [413, 'PARSE_ERROR']);
    const t = await answering({ status: 403, body: '' });
    assert.deepEqual(shown(await failed(put(client(t.url).c))), [403, 'HTTP_ERROR']);
  });

  it('details holds what the server said beside the code and the message, and is absent without it', async () => {
    const s = await answering(refusal(409, 'STORAGE_ALLOWANCE', { detail: 'd', usedBytes: 5, nextFreeAt: null }));
    const e = await failed(put(client(s.url).c));
    assert.deepEqual([e.detail, e.details], ['d', { usedBytes: 5, nextFreeAt: null }]);
    const t = await answering(refusal(409, 'PART_EXISTS', { detail: 'd' }));
    assert.equal('details' in await failed(put(client(t.url).c)), false);
    // Some refusals have a `details` of their own: a list, or an object.
    const list = [{ path: ['manifest'], message: 'Required' }];
    for (const [more, details] of [
      [{ details: list }, list], [{ details: { normalized: 'a' } }, { normalized: 'a' }], [{ details: [] }, []],
      [{ details: list, usedBytes: 5 }, { usedBytes: 5, details: list }], [{ details: { a: 1 }, usedBytes: 5 }, { usedBytes: 5, a: 1 }], [{ details: 'in words' }, { details: 'in words' }],
    ] as const) assert.deepEqual((await failed(put(client((await answering(refusal(400, 'VALIDATION_ERROR', more))).url).c))).details, details);
    for (const more of [{ details: null }, { details: {} }]) assert.equal('details' in await failed(put(client((await answering(refusal(400, 'X', more))).url).c)), false);
    const u = await answering({ status: 404, body: { statusCode: 404, error: 'Not Found', message: 'Route not found' } }); // the web server's own form
    const f = await failed(put(client(u.url).c));
    assert.deepEqual([...shown(f), 'details' in f], [404, 'HTTP_ERROR', false]);
  });

  it('nothing of a question, a part, a signature or a hash is in an error or a log', async () => {
    const said: unknown[] = [];
    const original = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    for (const k of Object.keys(original) as Array<keyof typeof original>) console[k] = (...a: unknown[]) => { said.push(a); };
    try {
      const secret = 'SECRET-WORD';
      const bytes = Buffer.from(secret.repeat(50));
      const calls: Array<(c: J41Client) => Promise<unknown>> = [
        (c) => c.putSealedPart(ID, 1, 2, bytes, sha256(bytes)),
        (c) => c.getDatasetPrice('s@', 'd', { edition: 1, question: { buy: 'rows', where: [], q: secret } }),
        (c) => c.sealSale(ID, { manifest: { v: 1, x: secret } as any, timestamp: 1, signature: secret }),
        (c) => c.declineSale(ID, { reason: 'too_large', note: secret }),
      ];
      const stopped = await listen((req) => { req.resume(); });
      const gone = await listen((req) => { req.socket.destroy(); });
      const page = await answering({ body: '<html>' });
      const formless = await answering({ body: {} });
      for (const s of [stopped, gone, page, formless]) {
        for (const call of calls) {
          const { c } = client(s.url, { timeout: 50, stallMs: 50, maxRetries: 1 });
          Object.assign(c as any, { priceMinMs: 50 });
          await assert.rejects(call(c), (e) => { said.push(inspect(e, { depth: 9, showHidden: true })); return true; });
        }
      }
      const text = inspect(said, { depth: 9, maxArrayLength: null, maxStringLength: null });
      assert.equal(said.length, 16);
      for (const word of [secret, sha256(bytes), bytes.toString('hex').slice(0, 20), '53 45 43 52 45 54']) assert.equal(text.includes(word), false, text.slice(0, 2000));
    } finally { Object.assign(console, original); }
  });
});

describe('an answer that breaks the rules of HTTP', () => {
  const secret = 'SECRET-WORD';
  const chunk = (text: string) => `${Buffer.byteLength(text).toString(16)}\r\n${text}\r\n`;
  const head = (type: string, ...more: string[]) => ['HTTP/1.1 200 OK', `content-type: ${type}`, ...more, '', ''].join('\r\n');
  const inTheHead = (type: string) => `${head(type, 'content-length: 1000', 'transfer-encoding: chunked')}${secret.repeat(90)}`;
  const inTheMiddle = (type: string, first: string) => `${head(type, 'transfer-encoding: chunked')}${chunk(first)}${secret.repeat(90)}`;
  const part = async (c: J41Client) => { for await (const _ of (await c.getSealedPart(ID, 1, 2, { from: 1 })).body); };
  const ranged = 'HTTP/1.1 206 Partial Content\r\ncontent-type: application/octet-stream\r\ncontent-range: bytes 1-999/1000\r\ntransfer-encoding: chunked\r\n\r\n';
  const CASES: Array<[string, (c: J41Client) => Promise<unknown>, string]> = [
    ...([['getSealedDelivery', (c) => c.getSealedDelivery(ID)], ['getJob', (c) => c.getJob(ID)], ['putSealedPart', (c) => put(c)], ['createJob', (c) => c.createJob({} as any)]] as Array<[string, (c: J41Client) => Promise<unknown>]>)
      .flatMap(([name, call]) => [[`${name}: the head`, call, inTheHead('application/json')], [`${name}: the middle`, call, inTheMiddle('application/json', '{"data":')]] as Array<[string, typeof call, string]>),
    ['getSealedPart: the head', part, inTheHead('application/octet-stream')],
    ['getSealedPart: the middle of a refusal', part, inTheMiddle('application/json', '{"error":').replace('200 OK', '409 Conflict')],
    ['getSealedPart: the middle of the part', part, `${ranged}${chunk('abc')}${secret.repeat(90)}`],
  ];
  for (const [name, call, answer] of CASES) {
    it(`${name}: an error that has nothing of it`, async () => {
      const url = await saying(answer);
      await assert.rejects(call(client(url, { maxRetries: 1 }).c), (e: any) => {
        const all = inspect(e, { depth: 9, showHidden: true, maxStringLength: null });
        assert.equal(all.includes(secret), false, all);
        // Node 24 gives the parser's error no code, and has another one for a head that says its length twice.
        assert.ok(e.cause === undefined || ['HTTPParserError', 'ResponseContentLengthMismatchError'].includes(e.cause.name) && e.cause.message.length > 20, `what was wrong is still said: ${all}`);
        return true;
      });
    });
  }
  it('(the same without our client has it)', async () => {
    const answer = await fetch(await saying(inTheMiddle('application/json', '{')));
    await assert.rejects(answer.text(), (e) => inspect(e, { depth: 9 }).includes(secret));
  });
});

// ── Downloading a part ──

async function read(part: { body: AsyncIterable<Uint8Array> }): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const c of part.body) chunks.push(c);
  return new Uint8Array(Buffer.concat(chunks));
}
/** Answers a download as Junction41 does, ranges too. */
const partServer = () => {
  const seen: Array<string | undefined> = [];
  return listen((req, res) => {
    seen.push(req.headers.range);
    const from = req.headers.range === undefined ? undefined : Number(/^bytes=(\d+)-$/.exec(req.headers.range)![1]);
    if (from !== undefined && from >= PART.length) return json(res, refusal(416, 'RANGE_NOT_SATISFIABLE', {}, { 'content-range': `bytes */${PART.length}` }));
    const bytes = PART.subarray(from ?? 0);
    res.writeHead(from === undefined ? 200 : 206, { ...BYTES, 'content-length': bytes.length,
      ...(from === undefined ? {} : { 'content-range': `bytes ${from}-${PART.length - 1}/${PART.length}` }) });
    return res.end(bytes);
  }).then((s) => ({ ...s, ranges: seen }));
};

describe('getSealedPart', () => {
  it('from the start, from the middle, the last byte, and from the end', async () => {
    const s = await partServer();
    const { c } = client(s.url);
    for (const from of [undefined, 0, 1, 400, 999]) {
      const part = await c.getSealedPart(ID, 1, 2, { from });
      assert.deepEqual([part.from, part.total], [from ?? 0, 1000]);
      assert.deepEqual(await read(part), PART.slice(from ?? 0));
    }
    assert.deepEqual(shown(await failed(c.getSealedPart(ID, 1, 2, { from: 1000 }))), [416, 'RANGE_NOT_SATISFIABLE']);
    assert.deepEqual(s.ranges, [undefined, undefined, 'bytes=1-', 'bytes=400-', 'bytes=999-', 'bytes=1000-']);
  });

  it('what it asks for', async () => {
    let seen: IncomingMessage | undefined;
    const s = await listen((req, res) => { seen = req; res.writeHead(200, { ...BYTES, 'content-length': PART.length }); res.end(PART); });
    await read(await client(s.url).c.getSealedPart(ID, 3, 14));
    assert.deepEqual([seen!.method, seen!.url, seen!.headers.cookie], ['GET', `/v1/jobs/${ID_PATH}/sealed/3/parts/14`, 'verus_session=tok']);
    assert.equal(seen!.headers['accept-encoding'], 'identity', 'or a proxy might pack it, and its length would be another');
  });

  it('a start that is no number of bytes is refused before anything is sent', async () => {
    const s = await partServer();
    for (const from of [-1, 1.5, NaN, Infinity, '5' as any]) assert.equal((await failed(client(s.url).c.getSealedPart(ID, 1, 2, { from }))).code, 'INVALID_RANGE');
    assert.equal(s.requests(), 0);
  });

  /** Answers 206 (or what `status` says) with these headers and these bytes. */
  const raw = (status: number, headers: Record<string, string | number>, bytes: Uint8Array) => listen((_req, res) => { res.writeHead(status, { ...BYTES, ...headers }); res.end(bytes); });
  const BAD: Array<[string, number, number, Record<string, string | number>, Uint8Array]> = [
    ['200 to a range: the beginning would go behind the end', 400, 200, { 'content-length': 1000 }, PART],
    ['200 that names the range', 400, 200, { 'content-range': 'bytes 400-999/1000', 'content-length': 600 }, PART.subarray(400)],
    ['another start', 400, 206, { 'content-range': 'bytes 300-999/1000', 'content-length': 700 }, PART.subarray(300)],
    ['another start, in chunks', 400, 206, { 'content-range': 'bytes 300-999/1000' }, PART.subarray(300)],
    ['the start of it all', 400, 206, { 'content-range': 'bytes 0-999/1000', 'content-length': 1000 }, PART],
    ['no content-range', 400, 206, { 'content-length': 600 }, PART.subarray(400)],
    ['a total that nobody knows', 400, 206, { 'content-range': 'bytes 400-999/*', 'content-length': 600 }, PART.subarray(400)],
    ['not up to the end', 400, 206, { 'content-range': 'bytes 400-899/1000', 'content-length': 500 }, PART.subarray(400, 900)],
    ['not up to the end, in chunks', 400, 206, { 'content-range': 'bytes 400-899/1000' }, PART.subarray(400, 900)],
    ['a length that isn\'t the range\'s', 400, 206, { 'content-range': 'bytes 400-999/1000', 'content-length': 500 }, PART.subarray(400, 900)],
    ['206 to no range', 0, 206, { 'content-range': 'bytes 0-999/1000', 'content-length': 1000 }, PART],
    ['no length', 0, 200, {}, PART],
    ['a page', 0, 200, { 'content-type': 'text/html', 'content-length': 1000 }, PART],
    ['an error with 200', 0, 200, { 'content-type': 'application/json', 'content-length': 1000 }, PART],
    ['bytes that don\'t say that they are', 400, 206, { 'content-type': 'text/plain', 'content-range': 'bytes 400-999/1000' }, PART.subarray(400)],
  ];
  for (const [what, from, status, headers, bytes] of BAD) {
    it(`${what}: an error`, async () => {
      const s = await raw(status, headers, bytes);
      assert.deepEqual([shown(await failed(client(s.url).c.getSealedPart(ID, 1, 2, { from }))), s.requests()], [[status, 'RESPONSE_INVALID'], 1]);
    });
  }

  it('a body that is shorter or longer than announced: an error, and no second request', async () => {
    const range = { 'content-range': 'bytes 400-999/1000' }; // with no content-length it comes in chunks
    for (const [bytes, code] of [[PART.subarray(400, 998), 'PART_INCOMPLETE'], [new Uint8Array(601), 'RESPONSE_INVALID'], [new Uint8Array(0), 'PART_INCOMPLETE']] as const) {
      const s = await raw(206, range, bytes);
      const part = await client(s.url).c.getSealedPart(ID, 1, 2, { from: 400 });
      assert.equal((await failed(read(part))).code, code);
      assert.equal(s.requests(), 1);
      assert.deepEqual(await read(part), new Uint8Array(0), 'nothing comes after an error');
    }
  });

  it('a connection that closes in the middle: what came is given, then it throws', async () => {
    const s = await listen((_req, res) => { res.writeHead(200, { ...BYTES, 'content-length': PART.length }); res.write(PART.subarray(0, 300)); setTimeout(() => res.socket!.destroy(), 30); });
    const part = await client(s.url).c.getSealedPart(ID, 1, 2);
    let got = 0;
    await assert.rejects(async () => { for await (const chunk of part.body) got += chunk.length; });
    assert.deepEqual([got, s.requests()], [300, 1]);
  });

  it('a server that stops sending: over after the time in which nothing moved', async () => {
    const s = await listen((_req, res) => { res.writeHead(200, { ...BYTES, 'content-length': PART.length }); res.write(PART.subarray(0, 300)); });
    const part = await client(s.url, { stallMs: 150 }).c.getSealedPart(ID, 1, 2);
    assert.deepEqual(shown(await failed(read(part))), [408, 'TIMEOUT']);
    const silent = await listen(() => {});
    assert.deepEqual([shown(await failed(client(silent.url, { stallMs: 100 }).c.getSealedPart(ID, 1, 2))), silent.requests()], [[408, 'TIMEOUT'], 3]);
  });

  it('a slow line isn\'t a stalled one, and neither is a slow disk', async () => {
    const s = await listen((_req, res) => {
      res.writeHead(200, { ...BYTES, 'content-length': PART.length });
      let at = 0;
      const timer = setInterval(() => { res.write(PART.subarray(at, at + 100)); at += 100; if (at >= PART.length) { clearInterval(timer); res.end(); } }, 60);
    });
    assert.deepEqual(await read(await client(s.url, { stallMs: 250 }).c.getSealedPart(ID, 1, 2)), PART);
    const t = await partServer();
    const part = await client(t.url, { stallMs: 50 }).c.getSealedPart(ID, 1, 2);
    await wait(150);
    let got = 0;
    for await (const chunk of part.body) { got += chunk.length; await wait(150); }
    assert.equal(got, PART.length);
  });

  /** Sends for ever, and knows when nobody listens any more. */
  const endless = async () => {
    let closed!: () => void;
    const hungUp = new Promise<void>((r) => { closed = r; });
    const s = await listen((_req, res) => {
      res.on('close', closed);
      res.writeHead(200, { ...BYTES, 'content-length': LARGE.length });
      res.write(LARGE.subarray(0, 100_000));
    });
    return { ...s, hungUp: Promise.race([hungUp.then(() => true), wait(2_000).then(() => false)]) };
  };

  it('leaving the loop closes the connection, and so does leaving before it', async () => {
    const s = await endless();
    for await (const _ of (await client(s.url, { stallMs: 60_000 }).c.getSealedPart(ID, 1, 2)).body) break;
    assert.equal(await s.hungUp, true);
    const t = await endless();
    const part = await client(t.url, { stallMs: 60_000 }).c.getSealedPart(ID, 1, 2);
    await part.body[Symbol.asyncIterator]().return!();
    assert.equal(await t.hungUp, true);
    assert.deepEqual(await read(part), new Uint8Array(0));
  });

  it('after a wrong answer the connection is closed too', async () => {
    let closed = false;
    const s = await listen((_req, res) => { res.on('close', () => { closed = true; }); res.writeHead(200, { ...BYTES, 'content-length': LARGE.length }); res.write(PART); });
    await failed(client(s.url).c.getSealedPart(ID, 1, 2, { from: 5 }));
    for (let i = 0; i < 100 && !closed; i++) await wait(10);
    assert.equal(closed, true);
  });

  it('the caller\'s signal ends it at every point, with the caller\'s own reason', async () => {
    const reason = new Error('the buyer pressed Ctrl-C');
    const aborted = async (p: Promise<unknown>) => assert.rejects(p, (e) => e === reason);

    const unused = await partServer();
    await aborted(client(unused.url).c.getSealedPart(ID, 1, 2, { signal: AbortSignal.abort(reason) }));
    assert.equal(unused.requests(), 0, 'before it starts');

    const silent = await listen(() => {});
    const a = new AbortController();
    setTimeout(() => a.abort(reason), 50);
    const { c: patient, waits } = client(silent.url, { stallMs: 60_000 });
    await aborted(patient.getSealedPart(ID, 1, 2, { signal: a.signal }));
    assert.deepEqual([silent.requests(), waits], [1, []], 'while it waits for the answer, and it isn\'t tried again');

    const s = await endless();
    const b = new AbortController();
    const part = await client(s.url, { stallMs: 60_000 }).c.getSealedPart(ID, 1, 2, { signal: b.signal });
    setTimeout(() => b.abort(reason), 50);
    await aborted(read(part));
    assert.equal(await s.hungUp, true, 'in the middle');

    const busy = await answering(refusal(429, 'TOO_MANY_TRANSFERS', {}, { 'retry-after': '50' }));
    const c = new J41Client({ apiUrl: busy.url, sessionToken: 'tok' }); // really waits
    const d = new AbortController();
    setTimeout(() => d.abort(reason), 100);
    const started = Date.now();
    assert.deepEqual(await longWaits(() => aborted(c.getSealedPart(ID, 1, 2, { signal: d.signal }))), { begun: 1, left: 0 });
    assert.ok(Date.now() - started < 5_000, 'between two tries');
    assert.equal(busy.requests(), 1);
  });

  it('leaves nothing behind on the caller\'s signal', async () => {
    const s = await partServer();
    const a = new AbortController();
    let listening = 0;
    const { addEventListener, removeEventListener } = a.signal;
    a.signal.addEventListener = (...args: any) => { listening++; return (addEventListener as any).apply(a.signal, args); };
    a.signal.removeEventListener = (...args: any) => { listening--; return (removeEventListener as any).apply(a.signal, args); };
    const { c } = client(s.url);
    await read(await c.getSealedPart(ID, 1, 2, { signal: a.signal }));
    for await (const _ of (await c.getSealedPart(ID, 1, 2, { signal: a.signal })).body) break;
    await failed(c.getSealedPart(ID, 1, 2, { from: 1000, signal: a.signal }));
    assert.equal(listening, 0);
    const busy = await answering(refusal(429, 'TOO_MANY_TRANSFERS', {}, { 'retry-after': '0' }));
    await failed(new J41Client({ apiUrl: busy.url }).getSealedPart(ID, 1, 2, { signal: a.signal }));
    assert.deepEqual([busy.requests(), listening], [3, 0]);
  });
});

// ── The types say what Junction41 sends ──

describe('a dispute with the key of the sale', () => {
  const KEY = 'c0ffee'.padEnd(64, '1');
  const CHECK = { status: 'failed', codes: ['ROW_COUNT'], details: ['The content has 99 rows, and the terms say 100.'], checkedAt: '2026-12-22T01:00:00.000Z' };
  const body = (seen: Seen[]) => JSON.parse(seen[0].body.toString());

  it('the key goes in the body with the filing, and nowhere else', async () => {
    const s = await answering({ body: { data: JOB } });
    assert.deepEqual(await client(s.url).c.disputeJob('job/1', 'Rows are missing', SIG, 7, { saleKey: KEY }), JOB);
    assert.deepEqual([s.seen[0].method, s.seen[0].url, body(s.seen)], ['POST', '/v1/jobs/job%2F1/dispute', { reason: 'Rows are missing', timestamp: 7, signature: SIG, saleKey: KEY }]);
    assert.ok(!JSON.stringify([s.seen[0].url, s.seen[0].headers]).includes(KEY));
  });

  it('without one the request is the one of before', async () => {
    for (const none of [[], [{}], [{ saleKey: undefined }]] as Array<[{ saleKey?: string }?]>) {
      const s = await answering({ body: { data: JOB } });
      await client(s.url).c.disputeJob('j', 'r', SIG, 7, ...none);
      assert.deepEqual(body(s.seen), { reason: 'r', timestamp: 7, signature: SIG });
    }
  });

  it('what is no key is refused before anything is sent, and the error doesn\'t say what it was', async () => {
    const s = await answering({ body: { data: JOB } });
    const { c } = client(s.url);
    for (const bad of [KEY.toUpperCase(), KEY.slice(1), `${KEY}\n`, `0x${KEY.slice(2)}`, '', null, { ivk: KEY }, [KEY], Buffer.from(KEY, 'hex')]) {
      const e = await failed(c.disputeJob('j', 'r', SIG, 7, { saleKey: bad as string }));
      assert.deepEqual(shown(e), [400, 'INVALID_SALE_KEY']);
      assert.ok(!inspect(e, { depth: 9, showHidden: true }).toLowerCase().includes('c0ffee'));
    }
    assert.equal(s.requests(), 0);
  });

  it('a refusal is sent once, and has nothing of the key', async () => {
    for (const [status, code] of [[422, 'SALE_KEY_DOES_NOT_FIT'], [503, 'SALE_CHECK_UNAVAILABLE'], [500, 'INTERNAL_ERROR']] as const) {
      const s = await answering(refusal(status, code, {}, { 'retry-after': 60 }));
      const e = await failed(client(s.url).c.disputeJob('j', 'r', SIG, 7, { saleKey: KEY }));
      assert.deepEqual([shown(e), s.requests()], [[status, code], 1]);
      assert.ok(!inspect(e, { depth: 9, showHidden: true }).includes(KEY));
    }
  });

  it('filed, and not checked because the data is deleted: the answer says so', async () => {
    const saleCheck = { code: 'SALE_DATA_DELETED', message: 'It is open, but not checked.' };
    const s = await answering({ body: { data: JOB, saleCheck } });
    assert.deepEqual(await client(s.url).c.disputeJob('j', 'r', SIG, 7, { saleKey: KEY }), { ...JOB, saleCheck });
  });

  it('getDispute has what the check found, null without a key, and nothing for another job', async () => {
    const dispute = { reason: 'r', action: 'pending' };
    for (const [more, wanted] of [[{ check: CHECK }, { ...dispute, check: CHECK }], [{ check: null }, { ...dispute, check: null }], [{}, dispute]]) {
      const s = await answering({ body: { dispute, ...more } });
      assert.deepEqual(await client(s.url).c.getDispute('j'), wanted);
    }
  });

  it('getDispute leaves out nothing that stands beside the dispute: what the seller promised at the hire, and whether the time is over', async () => {
    const beside = { deadline_at: '2026-12-28T10:00:00.000Z', deadline_owner: 'seller', deadline_passed: false, promisedRefundPercent: 50 };
    const s = await answering({ body: { dispute: { reason: 'r', action: 'pending' }, ...beside } });
    assert.deepEqual(await client(s.url).c.getDispute('j'), { reason: 'r', action: 'pending', ...beside });
  });
});

describe('the types', () => {
  const ts = require('typescript');
  const here = path.dirname(new URL(import.meta.url).pathname);
  /** What the compiler says of this file; tsx looks at no type. */
  function typeErrors(file: string): string[] {
    const program = ts.createProgram([file], {
      strict: true, noEmit: true, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10, target: ts.ScriptTarget.ES2022, skipLibCheck: true, esModuleInterop: true,
    });
    return ts.getPreEmitDiagnostics(program).filter((d: any) => d.file?.fileName === file).map((d: any) => `${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  }

  it('hold every answer that the backend\'s own tests expect, key by key', () => {
    assert.deepEqual(typeErrors(path.join(here, 'fixtures/sale-answers.ts')), []);
  });

  it('and the answers come through the client as they were sent', async () => {
    for (const [call, data] of [[(c: J41Client) => c.getDataset('s@', 'd'), DATASETS[1]], [(c: J41Client) => c.getJob(ID), JOB], [price, PRICE], [(c: J41Client) => c.getSealedDelivery(ID), DELIVERY]] as const) {
      assert.deepEqual(await call(client((await answering({ body: { data } })).url).c), data);
    }
  });

  it('an order has the terms of a sale, and nothing that only looks like them', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-typetest-'));
    try {
      const file = path.join(dir, 'probe.ts');
      const wrong = ["{ v: 1, dataset: 'd' }", "{ ...terms, sealTo: undefined }", "{ ...terms, price: 0.001 }", "{ ...terms, buy: 'half' }", "{ ...terms, where: 'x' }"];
      writeFileSync(file, `import type { CreateJobData } from ${JSON.stringify(path.resolve(here, '../src/index'))};
import { ORDER } from ${JSON.stringify(path.join(here, 'fixtures/sale-answers'))};
const terms = ORDER.datasetTerms;
${wrong.map((w, i) => `const w${i}: CreateJobData = { ...ORDER, datasetTerms: ${w} };`).join('\n')}
export { ${wrong.map((_, i) => `w${i}`).join(', ')} };
`);
      assert.equal(typeErrors(file).length, wrong.length, typeErrors(file).join('\n'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('an order goes out with its terms as they are', async () => {
    const s = await answering({ status: 201, body: { data: JOB } });
    await client(s.url).c.createJob(ORDER);
    assert.deepEqual(JSON.parse(s.seen[0].body.toString()), ORDER);
  });

  it('what may be missing must be looked at first', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-typetest-'));
    try {
      const file = path.join(dir, 'probe.ts');
      const src = JSON.stringify(path.resolve(here, '../src/index'));
      const lines = ['d.pricing.amount', 'd.wholePrice.amount', 'd.edition.number', 'd.fileName.length', 'j.sale.stage', 'j.sale!.payBy.length', 'j.sale!.check.status', 'j.sale!.check!.checkedAt.length', 'j.sale!.deliverAgainBy.length', 'j.sale!.disputeAnswer.action', 'j.payment!.address!.length; j.payment!.address.length'];
      writeFileSync(file, `import type { DatasetView, Job } from ${src};\ndeclare const d: DatasetView; declare const j: Job;\n${lines.join(';\n')};\nexport {};\n`);
      assert.equal(typeErrors(file).length, lines.length);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the reasons for a decline are Junction41\'s', () => {
    assert.deepEqual([...HIRE_DECLINE_REASONS], ['invite_only', 'no_time', 'not_mine', 'other']);
    assert.deepEqual([...SALE_DECLINE_REASONS], ['terms_invalid', 'signature_invalid', 'edition_gone', 'count_differs', 'address_unusable', 'too_large', 'seller_cannot_sell', ...HIRE_DECLINE_REASONS]);
    assert.ok(require('../dist/index.js').SALE_DECLINE_REASONS);
  });
});
