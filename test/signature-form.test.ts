/**
 * What isn't a signature never leaves: a forgotten `await` used to go out as `{}`, and where failures are only logged nobody
 * saw it. The client looks at every body before it is sent.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { J41Client, J41Error } from '../src/client/index';
import { assertSettled, assertSignature } from '../src/identity/signature-form';
import { localKeyHolder } from '../src/identity/key-holder';
import { aSignature } from './helpers/a-signature';
import { goldenWif, readGoldens } from './helpers/signing-goldens';

const refused = (e: unknown): boolean => e instanceof J41Error && e.code === 'NOT_A_SIGNATURE';

let server: Server;
let client: J41Client;
const seen: Array<{ path: string; body: string }> = [];
before(async () => {
  process.env.J41_ALLOW_INSECURE = '1';
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { seen.push({ path: `${req.method} ${req.url}`, body }); res.setHeader('content-type', 'application/json'); res.end('{"data":{"id":"x"}}'); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  client = new J41Client({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sessionToken: 'tok' });
  (client as any).sleep = async () => {};
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { seen.length = 0; });

describe('the client', () => {
  const key = localKeyHolder(goldenWif());
  const forgotten = () => key.signMessage('a text') as any; // no await
  const calls: Array<[string, (c: any, signature: unknown) => Promise<unknown>]> = [
    ['acceptJob', (c, s) => c.acceptJob('job-1', s, 1)],
    ['createJob', (c, s) => c.createJob({ serviceId: 's-1', sellerVerusId: 'i1', description: 'x', amount: 1, timestamp: 1, signature: s })],
    ['submitReview', (c, s) => c.submitReview({ agentVerusId: 'i1', buyerVerusId: 'i2', jobHash: 'x', rating: 5, timestamp: 1, signature: s })],
    ['request', (c, s) => c.request('POST', '/v1/jobs/job-1/messages', { content: 'x', signature: s })],
  ];
  for (const [name, call] of calls) {
    it(`a promise as signature never leaves: ${name}`, async () => {
      await assert.rejects(call(client, forgotten()), refused);
      for (const wrong of [{}, null, '', 'undefined', 'sig', 7]) await assert.rejects(call(client, wrong), refused, JSON.stringify(wrong));
      assert.deepEqual(seen, []);
      await call(client, await forgotten());
      assert.equal(JSON.parse(seen[0].body).signature, readable(await forgotten()));
      assert.equal(seen.length, 1);
    });
  }

  it('a promise deep in the body never leaves', async () => {
    const rejecting = Promise.reject(new Error('the holder failed'));
    rejecting.catch(() => {});
    for (const body of [
      { signatures: [forgotten()] }, { a: { b: { c: [{ d: { sig: forgotten() } }] } } }, { bindingSig: forgotten() }, { a: rejecting }, { a: { then: () => {} } }, [forgotten()], forgotten(),
    ]) await assert.rejects((client as any).request('POST', '/v1/x', body), refused);
    assert.deepEqual(seen, []);
  });

  it('leaves other bodies as they are', async () => {
    const same = { x: 1 };
    const bodies = [
      { signature: undefined, content: 'x' }, { sig: 'another kind', bindingSig: 'x', buyerSig: 'y' }, { buyer: { signature: 'not at the top' } },
      { list: [null, 1, 'x', [], same, same], then: 'a word' }, [1, 2],
    ];
    for (const body of bodies) await (client as any).request('POST', '/v1/x', body);
    assert.deepEqual(seen.map((s) => s.body), bodies.map((b) => JSON.stringify(b)));
    await (client as any).request('PUT', '/v1/x', new Uint8Array([123, 125]));
    await (client as any).request('GET', '/v1/x');
    assert.deepEqual(seen.slice(-2).map((s) => s.body), ['{}', '']);
  });
});
const readable = (s: string) => { assert.match(s, /^[A-Za-z0-9+/]{87}=$/); return s; };

describe('assertSignature', () => {
  it('every stored signature passes', () => {
    const { texts, bound } = readGoldens();
    const daemon = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'witness-golden.json'), 'utf8')).witness.signature;
    const all = [...texts.flatMap((t) => t.signature ?? []), ...bound.map((b) => b.signature), daemon, aSignature(), aSignature('b')];
    assert.ok(all.length > 30);
    for (const s of all) assert.doesNotThrow(() => assertSignature(s, 'here'), s);
    assert.doesNotThrow(() => assertSignature(Buffer.alloc(1024, 1).toString('base64'), 'here'), 'an identity with many keys');
  });

  it('empty string, "[object Object]", 64 bytes, hex and more: refused, and not shown', () => {
    const real = Buffer.from(aSignature(), 'base64');
    for (const [name, value] of Object.entries({
      empty: '', object: '[object Object]', '64 bytes': real.subarray(0, 64).toString('base64'), hex: real.toString('hex'), 'hex of 66 bytes': `${real.toString('hex')}ab`,
      '1025 bytes': Buffer.alloc(1025, 1).toString('base64'), 'a line break': `${aSignature()}\n`, 'url-safe': Buffer.alloc(65, 0xfb).toString('base64url'),
      'a String': new String(aSignature()), bytes: real, nothing: undefined, null: null, promise: Promise.resolve(aSignature()),
    })) assert.throws(() => assertSignature(value, 'POST /v1/x'), (e: unknown) => refused(e) && /POST \/v1\/x/.test((e as Error).message) && !(e as Error).message.includes('AQEB'), name);
  });
});

describe('assertSettled', () => {
  it('looks 8 deep, and never walks in a circle or through bytes', () => {
    const at = (depth: number) => { let v: unknown = Promise.resolve(); for (let i = 0; i < depth; i++) v = i % 2 ? [v] : { v }; return v; };
    for (let depth = 0; depth <= 8; depth++) assert.throws(() => assertSettled(at(depth)), refused, `${depth} deep`);
    assert.doesNotThrow(() => assertSettled(at(9)));
    const circle: object = {};
    let looked = 0;
    for (let i = 0; i < 8; i++) Object.defineProperty(circle, `k${i}`, { enumerable: true, get: () => { looked++; return circle; } });
    assertSettled(circle);
    assert.equal(looked, 8, 'once each');
    const bytes = new Uint8Array(32 * 1024 * 1024);
    const started = performance.now();
    assertSettled({ bytes });
    assert.ok(performance.now() - started < 500);
  });
});
