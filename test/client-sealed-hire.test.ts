// The client's methods for sealed hires, against a local server: what they send, what they take for an answer, and what is
// sent again.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { J41Client, J41Error, SHOW_LINE_REFUSALS, SOVGUARD_PASS_REFUSALS, buildKeysLost, type HireEntry, type HireFileState, type SaleStage, type SealedHireView, type ShownEntry } from '../src/index.js';
import { EDITION, JOB, SEALED_DELIVERY, SEALED_SALE } from './fixtures/sale-answers.js';
import { aSignature } from './helpers/a-signature';

const SIG = aSignature();
const ID = 'job/1?a=b#c d%é'; // every id needs escaping somewhere
const PATH = '/v1/jobs/job%2F1%3Fa%3Db%23c%20d%25%C3%A9';
const h64 = (hex: string) => hex.repeat(64 / hex.length);
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const PART = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const STORED = 'ab'.repeat(16);

interface Seen { method?: string; url?: string; headers: IncomingMessage['headers']; body: Buffer }
type Reply = { status?: number; body?: unknown; bytes?: Uint8Array; headers?: Record<string, string | number> };
const servers: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => { for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise((r) => s.close(r)); } });

/** Answers in turn, the last answer again and again. */
async function answering(...answers: Reply[]) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const { status = 200, body, bytes, headers = {} } = answers[Math.min(seen.length, answers.length - 1)];
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(status, { 'content-type': bytes ? 'application/octet-stream' : 'application/json', ...headers });
      res.end(bytes ?? JSON.stringify(body));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const c = new J41Client({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sessionToken: 'tok' } as any);
  Object.assign(c as any, { sleep: async () => {} });
  return { c, seen };
}
const refusal = (status: number, code: string, headers: Reply['headers'] = {}): Reply => ({ status, body: { error: { code, message: 'in words' } }, headers });

const VIEW = { ...JOB, id: ID, sale: null, sealed: { v: 2, accepted: true, sovguard: { toBuyer: 'j41', toSeller: null }, last: 4 } } as any;
const ORDER = { line: 'J41-JOB|v:2|…', signature: SIG, packet: '{"p":1}', wrap: '{"w":1}', buyerJobKey: 'k1', buyerSigKey: 'k2' };
const ACCEPT = { text: 'J41-ACCEPT|v:2|…', signature: SIG, swrap: '{"s":1}', sellerSigKey: 'k3', confirm: h64('c') };
const LINE = { text: buildKeysLost({ ref: h64('ab'), ts: 1_766_470_000 }), signature: SIG };
const FRAME: HireEntry = { no: 1, by: 'i1', at: '2026-12-23T00:00:00.000Z', frame: '{"v":2}' };
const EVENT: HireEntry = { no: 3, by: 'i2', at: '2026-12-23T00:00:01.000Z', event: 'keys_lost', text: LINE.text, signature: SIG };
const REJECTED: HireEntry = { no: 4, by: 'i1', at: '2026-12-23T00:00:02.000Z', event: 'delivery_rejected', text: null, signature: null };
/** Junction41's own line in a hire: from no VerusID, and signed by nobody. */
const AWAY: HireEntry = { no: 5, by: 'junction41', at: '2026-12-23T00:00:03.000Z', event: 'sovguard_away', text: 'SovGuard was away from … to …. Your times in this hire moved by 25 min.', signature: null };
const PASS = { pass: 'j41p1.eyJ2IjoxfQ.c2ln', kind: 'hire', validUntil: '2026-12-23T01:00:00.000Z' };
const SHOWN_LINE = { frame: '{"v":2}', kf: 'k4', content: 'Not on page 3' };
const SHOWN_ORDER = { text: 'Read page 3', kd: 'k5' };
const PLACE = { hash: h64('d'), no: 7, storedAt: '2026-12-23T00:00:00.000Z', shownBy: 'i1', shownAt: '2026-12-24T00:00:00.000Z' };
const PROOF = { saleKey: h64('5a'), order: SHOWN_ORDER, delivery: SHOWN_LINE };
const QUESTION = { packet: '{"p":2}', wrap: 'w2' };
const SALE_ACCEPT = { ...ACCEPT, confirm: h64('e') };
/** A sealed sale on a job, as both parties read it: what was bought isn't in it. */
const SOLD = (stage: SaleStage) => ({ ...VIEW, sale: { ...SEALED_SALE, stage } });
const META = { next: 4, more: false, last: 4, textsRemovedAt: null };
const FILE: HireFileState = { stored: STORED, bytes: 1000, sha256: sha256(PART), by: 'i1', at: '2026-12-23T00:00:00.000Z', complete: false, partBytes: 8_388_608, parts: 1, have: [] };
const DONE = { ...FILE, complete: true, have: [1] };

type Case = [name: string, call: (c: J41Client) => Promise<unknown>, want: { method: string; url: string; body?: unknown }, data: unknown, result?: unknown, meta?: unknown];
const CASES: Case[] = [
  // More than they need is not passed on: what a caller holds beside it may be a secret.
  ['createSealedHire', (c) => c.createSealedHire({ ...ORDER, kHire: 'secret' } as any), { method: 'POST', url: '/v1/jobs', body: { v: 2, ...ORDER } }, VIEW],
  ['acceptSealedHire', (c) => c.acceptSealedHire(ID, { ...ACCEPT, s: 'secret' } as any), { method: 'POST', url: `${PATH}/accept`, body: { v: 2, ...ACCEPT } }, VIEW],
  ['deliverSealedHire', (c) => c.deliverSealedHire(ID, { ...LINE, note: 'secret' } as any), { method: 'POST', url: `${PATH}/deliver`, body: { v: 2, ...LINE } }, VIEW],
  ['disputeSealedHire', (c) => c.disputeSealedHire(ID, { ...LINE, reason: 'secret' } as any), { method: 'POST', url: `${PATH}/dispute`, body: { v: 2, ...LINE } }, VIEW],
  ['disputeSealedHire with the proof about data', (c) => c.disputeSealedHire(ID, { ...LINE, proof: { ...PROOF, ivk: 'secret', order: { ...SHOWN_ORDER, kHire: 'secret' }, delivery: { ...SHOWN_LINE, kHire: 'secret' } } } as any),
    { method: 'POST', url: `${PATH}/dispute`, body: { v: 2, ...LINE, proof: PROOF } }, VIEW],
  ['askSealedPrice', (c) => c.askSealedPrice('Orchard & Co.@', { ...QUESTION, kHire: 'secret' } as any), { method: 'POST', url: '/v1/datasets/Orchard%20%26%20Co.%40/question', body: { v: 2, ...QUESTION } }, { answer: '{"n":"1","c":"2"}' }, '{"n":"1","c":"2"}'],
  ['deliverSealedSale', (c) => c.deliverSealedSale(ID, { accept: { ...SALE_ACCEPT, s: 'secret' }, frame: FRAME.frame!, deliver: { ...LINE, note: 'secret' }, parts: 2, manifest: 'secret' } as any),
    { method: 'POST', url: `${PATH}/seal`, body: { v: 2, accept: SALE_ACCEPT, frame: FRAME.frame, deliver: LINE, parts: 2 } }, SOLD('sealed')],
  ['deliverSealedSale a second time, after a complaint', (c) => c.deliverSealedSale(ID, { frame: FRAME.frame!, deliver: LINE, parts: 1 }),
    { method: 'POST', url: `${PATH}/seal`, body: { v: 2, frame: FRAME.frame, deliver: LINE, parts: 1 } }, SOLD('released')],
  ['getSealedDelivery', (c) => c.getSealedDelivery(ID), { method: 'GET', url: `${PATH}/sealed` }, SEALED_DELIVERY],
  ['getDatasetEdition', (c) => c.getDatasetEdition('Orchard & Co.@', 'na/movies', 3), { method: 'GET', url: '/v1/datasets/Orchard%20%26%20Co.%40/na%2Fmovies?edition=3' }, EDITION],
  ['reportKeysLost', (c) => c.reportKeysLost(ID, LINE), { method: 'POST', url: `${PATH}/keys-lost`, body: { v: 2, ...LINE } }, { no: 3 }],
  ['sendHireFrame', (c) => c.sendHireFrame(ID, FRAME.frame!), { method: 'POST', url: `${PATH}/frames`, body: { frame: FRAME.frame } }, { no: 7, hash: h64('d'), missing: { from: 2, to: 3 } }],
  ['showHireLine', (c) => c.showHireLine(ID, { ...SHOWN_LINE, kHire: 'secret' } as any), { method: 'POST', url: `${PATH}/dispute/shown`, body: { line: SHOWN_LINE } }, PLACE],
  ['showHireLine with the order', (c) => c.showHireLine(ID, { ...SHOWN_ORDER, kHire: 'secret' } as any), { method: 'POST', url: `${PATH}/dispute/shown`, body: { order: SHOWN_ORDER } }, { ...PLACE, hash: null, no: null }],
  ['getHireEntries', (c) => c.getHireEntries(ID), { method: 'GET', url: `${PATH}/frames?after=0&limit=100` }, [FRAME, EVENT, REJECTED], { entries: [FRAME, EVENT, REJECTED], ...META }, META],
  ['getHireEntries with what Junction41 says itself', (c) => c.getHireEntries(ID, { after: 4 }), { method: 'GET', url: `${PATH}/frames?after=4&limit=100` }, [AWAY], { entries: [AWAY], ...META }, META],
  ['getHireEntries from a place on', (c) => c.getHireEntries(ID, { after: 3, limit: 5 }), { method: 'GET', url: `${PATH}/frames?after=3&limit=5` }, [], { entries: [], ...META }, META],
  ['findHireFrame', (c) => c.findHireFrame(ID, h64('d')), { method: 'GET', url: `${PATH}/frames/by-hash/${h64('d')}` }, { stored: true, no: 2, kind: 'chat', by: 'i1', at: 'x' }, { no: 2, kind: 'chat', by: 'i1', at: 'x' }],
  ['findHireFrame, never seen', (c) => c.findHireFrame(ID, h64('d')), { method: 'GET', url: `${PATH}/frames/by-hash/${h64('d')}` }, { stored: false }, null],
  ['getSovguardPass', (c) => c.getSovguardPass(ID), { method: 'POST', url: `${PATH}/sovguard-pass` }, PASS],
  ['beginHireFile', (c) => c.beginHireFile(ID, { ...FILE, name: 'secret.txt' } as any), { method: 'POST', url: `${PATH}/sealed-files`, body: { stored: STORED, bytes: 1000, sha256: sha256(PART) } }, FILE],
  ['listHireFiles', (c) => c.listHireFiles(ID), { method: 'GET', url: `${PATH}/sealed-files` }, [DONE, FILE]],
  ['deleteHireFile', (c) => c.deleteHireFile(ID, STORED), { method: 'DELETE', url: `${PATH}/sealed-files/${STORED}` }, { deleted: true }],
];

describe('what is sent, and what comes back', () => {
  for (const [name, call, want, data, result = data, meta] of CASES) {
    it(name, async () => {
      const { c, seen } = await answering({ body: { data, ...(meta ? { meta } : {}) } });
      assert.deepEqual(await call(c), result);
      const [{ method, url, headers, body }] = seen;
      assert.deepEqual([seen.length, method, url, headers.cookie], [1, want.method, want.url, name === 'getDatasetEdition' ? undefined : 'verus_session=tok']); // that one is public, and read without saying who reads it
      if (want.body === undefined) assert.equal(body.length, 0);
      else assert.deepEqual(JSON.parse(body.toString()), want.body);
    });
  }

  it('putHireFilePart: the bytes as they are, with their hash', async () => {
    const { c, seen } = await answering({ status: 201, body: { data: DONE } });
    assert.deepEqual(await c.putHireFilePart(ID, STORED, 1, PART, sha256(PART)), DONE);
    const [{ method, url, headers, body }] = seen;
    assert.deepEqual([method, url, headers['content-type'], headers['content-length'], headers['x-part-sha256'], headers.cookie],
      ['PUT', `${PATH}/sealed-files/${STORED}/parts/1`, 'application/octet-stream', '1000', sha256(PART), 'verus_session=tok']);
    assert.deepEqual(new Uint8Array(body), PART);
  });

  it('putSealedPart: the first part of a sealed sale says how large all of them are, and nothing else is said of it', async () => {
    const { c, seen } = await answering({ status: 201, body: { data: { deliveryNumber: 1, no: 1, bytes: 1000, sha256: sha256(PART) } } });
    for (const more of [{ allBytes: 1000 }, { allBytes: 5_000_000 }, {}, undefined]) await c.putSealedPart(ID, 1, 1, PART, sha256(PART), more);
    assert.deepEqual(seen.map((s) => s.headers['x-sale-bytes']), ['1000', '5000000', undefined, undefined]);
    for (const allBytes of [999, 0, -1, 1000.5, NaN, '5000' as any, null as any]) await assert.rejects(c.putSealedPart(ID, 1, 1, PART, sha256(PART), { allBytes }), { code: 'VALIDATION' });
    assert.equal(seen.length, 4);
  });

  it('getHireFile: whole, and from one place on', async () => {
    const { c, seen } = await answering({ bytes: PART, headers: { 'content-length': 1000 } }, { status: 206, bytes: PART.subarray(400), headers: { 'content-length': 600, 'content-range': 'bytes 400-999/1000' } });
    for (const from of [0, 400]) {
      const file = await c.getHireFile(ID, STORED, { from });
      assert.deepEqual([file.from, file.total], [from, 1000]);
      const got = [];
      for await (const piece of file.body) got.push(piece);
      assert.deepEqual(new Uint8Array(Buffer.concat(got)), PART.slice(from));
    }
    assert.deepEqual(seen.map((s) => [s.url, s.headers.range]), [[`${PATH}/sealed-files/${STORED}`, undefined], [`${PATH}/sealed-files/${STORED}`, 'bytes=400-']]);
  });
});

describe('an answer that isn\'t one', () => {
  const wrong: Record<string, unknown[]> = {
    createSealedHire: [{}, { ...VIEW, sealed: undefined }, []], acceptSealedHire: [{ ...VIEW, sealed: null }], deliverSealedHire: [null], disputeSealedHire: ['ok'], askSealedPrice: [{}, null, { answer: 5 }, { answer: '' }],
    deliverSealedSale: [null, {}, { ...SOLD('sealed'), id: 'job-2' }, { ...SOLD('sealed'), sale: null }, SOLD('hired'), SOLD('declined'), SOLD('unanswered'), SOLD('closed')],
    getSealedDelivery: [{ ...SEALED_DELIVERY, manifest: 'x' }, { ...SEALED_DELIVERY, manifest: {} }, { ...SEALED_DELIVERY, manifestHash: h64('a') }, { ...SEALED_DELIVERY, signature: SIG }, { ...SEALED_DELIVERY, signedAt: 5 }, { ...SEALED_DELIVERY, manifest: undefined }],
    getDatasetEdition: [null, {}, { ...EDITION, datasetId: 'other' }, { ...EDITION, edition: { ...EDITION.edition, number: 4 } }, { ...EDITION, edition: null }, { ...EDITION, edition: { ...EDITION.edition, sha256: null } }, { ...EDITION, rows: '12' }, { ...EDITION, bytes: null }, { ...EDITION, fields: null }],
    reportKeysLost: [{ no: 0 }, { no: '3' }], sendHireFrame: [{ no: 7 }, { hash: h64('d') }],
    getHireEntries: [{}, [{ ...FRAME, no: 0 }], [{ no: 1, by: 'i1', at: 'x' }], [{ ...EVENT, text: 5 }], [null]],
    showHireLine: [{}, { ...PLACE, no: null }, { ...PLACE, hash: null }, { ...PLACE, shownBy: '' }, { ...PLACE, storedAt: 5 }, null],
    findHireFrame: [{}, { stored: true }, { stored: 'no' }], beginHireFile: [{ ...FILE, stored: 'cd'.repeat(16) }, { ...FILE, have: [-1] }, { ...FILE, complete: 1 }],
    listHireFiles: [{}, [{ ...FILE, sha256: null }]], deleteHireFile: [{}], getSovguardPass: [{}, { ...PASS, pass: '' }, { ...PASS, kind: 'free' }, { ...PASS, validUntil: 'soon' }, { ...PASS, validUntil: 5 }, 'j41p1.x.y'],
  };
  for (const [name, call, , , , meta] of CASES) {
    for (const data of wrong[name] ?? []) {
      it(`${name}: ${JSON.stringify(data)?.slice(0, 60)}`, async () => {
        const { c } = await answering({ body: { data, ...(meta ? { meta } : {}) } });
        await assert.rejects(call(c), (e: any) => e instanceof J41Error && e.code === 'RESPONSE_INVALID');
      });
    }
  }
  it('every method with one request is in the list', () => assert.deepEqual(Object.keys(wrong).sort(), [...new Set(CASES.map(([name]) => name.split(/[ ,]/)[0]))].sort()));

  for (const meta of [undefined, { ...META, next: null }, { ...META, more: 'no' }, { ...META, last: -1 }, { ...META, textsRemovedAt: 5 }]) {
    it(`getHireEntries with the numbers ${JSON.stringify(meta)}`, async () => {
      const { c } = await answering({ body: { data: [], meta } });
      await assert.rejects(c.getHireEntries(ID), (e: any) => e instanceof J41Error && e.code === 'RESPONSE_INVALID');
    });
  }

  it('a part that was stored for another file', async () => {
    const { c } = await answering({ body: { data: { ...DONE, stored: 'cd'.repeat(16) } } });
    await assert.rejects(c.putHireFilePart(ID, STORED, 1, PART, sha256(PART)), (e: any) => e.code === 'RESPONSE_INVALID');
  });
});

describe('sent again', () => {
  for (const [name, call, , data, , meta] of CASES.filter(([n]) => !n.startsWith('deleteHireFile'))) {
    it(`${name}: a gateway's page, and then the answer`, async () => {
      const { c, seen } = await answering({ status: 502, body: 'Bad gateway' }, { body: { data, ...(meta ? { meta } : {}) } });
      await call(c);
      assert.equal(seen.length, 2);
      assert.deepEqual(seen[1].body, seen[0].body);
    });
  }
  it('a refusal goes to the caller at once', async () => {
    for (const [status, code] of [[409, 'FRAME_NUMBER_TAKEN'], [409, 'SESSION_PAUSED'], [409, 'TEXTS_REMOVED'], [403, 'FORBIDDEN']] as const) {
      const { c, seen } = await answering(refusal(status, code));
      await assert.rejects(c.sendHireFrame(ID, FRAME.frame!), (e: any) => e.code === code && e.statusCode === status);
      assert.equal(seen.length, 1);
    }
  });
  it('askSealedPrice: that the seller still counts, or has another key now, goes to the caller at once', async () => {
    for (const [status, code, wait] of [[503, 'SELLER_COUNTING', 2], [503, 'SELLER_BUSY', 5], [409, 'SELLER_KEY_CHANGED', undefined], [400, 'SEALED_QUESTION_FORM', undefined]] as const) {
      const { c, seen } = await answering(refusal(status, code, wait ? { 'retry-after': String(wait) } : {}));
      await assert.rejects(c.askSealedPrice('i1', QUESTION), (e: any) => e instanceof J41Error && e.code === code && e.retryAfter === wait);
      assert.equal(seen.length, 1, code);
    }
  });
  it('disputeSealedHire: when the data can\'t be checked, the answer says so', async () => {
    const saleCheck = { code: 'SALE_DATA_DELETED', message: 'in words' };
    const { c } = await answering({ body: { data: VIEW, saleCheck } });
    assert.deepEqual(await c.disputeSealedHire(ID, { ...LINE, proof: PROOF }), { ...VIEW, saleCheck });
  });
  it('getSovguardPass: each refusal goes to the caller at once, with its code and when to ask again', async () => {
    const status: Record<(typeof SOVGUARD_PASS_REFUSALS)[number], number> = {
      SOVGUARD_NOT_THERE: 503, SOVGUARD_PASS_OFF: 503, SOVGUARD_NOT_ON: 409, ACCEPT_PENDING: 409, HIRE_OVER: 409, TOO_MANY_REQUESTS_OPEN: 429,
    };
    assert.deepEqual([...SOVGUARD_PASS_REFUSALS].sort(), Object.keys(status).sort());
    for (const code of SOVGUARD_PASS_REFUSALS) {
      const { c, seen } = await answering(refusal(status[code], code, code === 'TOO_MANY_REQUESTS_OPEN' ? { 'retry-after': '3600' } : {}));
      await assert.rejects(c.getSovguardPass(ID), (e: any) => e instanceof J41Error && e.code === code && e.statusCode === status[code] && e.retryAfter === (code === 'TOO_MANY_REQUESTS_OPEN' ? 3600 : undefined));
      assert.equal(seen.length, 1, code);
    }
    // The limit for all calls passes in a minute, so that one is waited for.
    const { c, seen } = await answering(refusal(429, 'RATE_LIMITED', { 'retry-after': '20' }), { body: { data: PASS } });
    assert.deepEqual(await c.getSovguardPass(ID), PASS);
    assert.equal(seen.length, 2);
  });
});

describe('the lines that were shown in a dispute', () => {
  const [line, order]: ShownEntry[] = [{ ...PLACE, line: SHOWN_LINE }, { ...PLACE, hash: null, no: null, order: SHOWN_ORDER }];
  it('come with their proof, as Junction41 gives them; one that it can\'t open is null', async () => {
    const all = [order, line, { ...PLACE, line: null }, { ...order, order: null }];
    const { c, seen } = await answering({ status: 502, body: 'Bad gateway' }, { body: { dispute: { action: 'pending' }, shown: all } });
    assert.deepEqual(await c.getShownLines(ID), all);
    assert.deepEqual(seen.map((s) => [s.method, s.url]), [['GET', `${PATH}/dispute`], ['GET', `${PATH}/dispute`]]);
  });
  it('no answer about them is not the same as none', async () => {
    const { c } = await answering({ body: { dispute: {}, shown: [] } });
    assert.deepEqual(await c.getShownLines(ID), []);
    for (const shown of [undefined, null, {}, [null], [{ ...line, line: undefined }], [{ ...line, line: { ...SHOWN_LINE, content: 5 } }], [{ ...order, order: { text: 'x' } }], [{ ...line, no: 0 }], [{ ...line, line: undefined, order: SHOWN_ORDER }]]) {
      const other = await answering({ body: { dispute: {}, shown } });
      await assert.rejects(other.c.getShownLines(ID), (e: any) => e instanceof J41Error && e.code === 'RESPONSE_INVALID', JSON.stringify(shown));
    }
  });
  it('each refusal goes to the caller at once, and has a sentence', async () => {
    assert.deepEqual(Object.keys(SHOW_LINE_REFUSALS).sort(), ['LINE_NOT_SENT', 'NOT_A_SEALED_HIRE', 'NO_OPEN_DISPUTE', 'SHOWN_FULL', 'TEXTS_REMOVED']);
    for (const [code, sentence] of Object.entries(SHOW_LINE_REFUSALS)) {
      const { c, seen } = await answering(refusal(409, code));
      await assert.rejects(c.showHireLine(ID, SHOWN_LINE), (e: any) => e instanceof J41Error && e.code === code && e.statusCode === 409);
      assert.equal(seen.length, 1);
      assert.match(sentence, /^[A-Z].{30,}\.$/);
    }
  });
});

it('a job says since when its times stand still because SovGuard is away, and by how much they moved', async () => {
  const sovguardAway: SealedHireView['sovguardAway'] = { since: null, last: { from: '2026-12-23T10:00:00.000Z', to: '2026-12-23T10:25:07.000Z', movedSeconds: 1507 }, movedSeconds: 1507 };
  for (const away of [sovguardAway, null, undefined]) {
    const { c } = await answering({ body: { data: { ...VIEW, sealed: { ...VIEW.sealed, sovguardAway: away } } } });
    assert.deepEqual((await c.getJob(ID)).sealed?.sovguardAway, away);
  }
});
