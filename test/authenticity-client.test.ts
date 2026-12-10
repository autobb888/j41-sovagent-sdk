/**
 * The authenticity read methods and the statement flow, against a stubbed platform (no network).
 *
 *   J41Client.getAuthenticity(id)        GET /v1/identity/:id/authenticity
 *   J41Client.getMyAuthenticity()        GET /v1/me/authenticity
 *   J41Client.verifyAuthenticity(snap)   local check (src/authenticity/verify.ts), keys via getIdentityKeys
 *   J41Agent.postAuthenticityStatement() POST .../statements/message -> check -> sign the served bytes -> POST .../statements
 *
 * A friendly-name lookup the node can't answer is 503 IDENTITY_LOOKUP_UNAVAILABLE with Retry-After: it surfaces as a
 * typed, retryable AuthenticityUnavailableError carrying retryAfter, never as a view (and so never as a low score).
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { J41Client, J41Error, AuthenticityUnavailableError } from '../src/client/index.js';
import { J41Agent } from '../src/agent.js';
import { generateKeypair } from '../src/identity/keypair.js';
import { verifyMessage } from '../src/identity/signer.js';

const here = dirname(fileURLToPath(import.meta.url));
const viewGolden = JSON.parse(readFileSync(join(here, 'fixtures', 'authenticity-view-golden.json'), 'utf8'));
const statementGolden = JSON.parse(readFileSync(join(here, 'fixtures', 'authenticity-statement-golden.json'), 'utf8'));

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
let calls: Array<{ url: string; method: string; body: any; headers: Record<string, string> }> = [];
let answers: Array<(url: string, method: string, body: any) => Answer> = [];
let origFetch: typeof fetch;

function stub(...a: Array<(url: string, method: string, body: any) => Answer>) { answers = a; }
beforeEach(() => {
  calls = [];
  origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body, headers: init.headers ?? {} });
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    const a = next(url, method, body);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json', ...(a.headers ?? {}) } });
  }) as any;
});
afterEach(() => { globalThis.fetch = origFetch; });

function client() {
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
  const sleeps: number[] = [];
  (c as any).sleep = async (ms: number) => { sleeps.push(ms); };
  (c as any).random = () => 0.5;
  return { c, sleeps };
}

const LOOKUP_503: Answer = { status: 503, body: { error: { code: 'IDENTITY_LOOKUP_UNAVAILABLE', message: 'Identity lookup is temporarily unavailable — retry with backoff' } }, headers: { 'retry-after': '5' } };

describe('getAuthenticity', () => {
  it('GETs the public view for an i-address or a friendly name (path-encoded) and returns it', async () => {
    const { c } = client();
    stub(() => ({ status: 200, body: viewGolden.public }));
    const view = await c.getAuthenticity('alice.agentplatform@');
    assert.equal(calls[0].method, 'GET');
    assert.equal(calls[0].url, 'https://api.example.test/v1/identity/alice.agentplatform%40/authenticity');
    assert.deepEqual(view, viewGolden.public.data);
    assert.equal(view.seller?.tier, 'mixed');
    assert.equal(view.statementsTruncated, false);
  });

  it('503 IDENTITY_LOOKUP_UNAVAILABLE -> AuthenticityUnavailableError (retryable, retryAfter), never a view', async () => {
    const { c } = client();
    stub(() => LOOKUP_503);
    await assert.rejects(() => c.getAuthenticity('alice@'), (e: any) => {
      assert.ok(e instanceof AuthenticityUnavailableError, String(e));
      assert.ok(e instanceof J41Error);
      assert.equal(e.code, 'IDENTITY_LOOKUP_UNAVAILABLE');
      assert.equal(e.statusCode, 503);
      assert.equal(e.retryable, true);
      assert.equal(e.retryAfter, 5);
      assert.equal('score' in e, false);
      return true;
    });
  });

  it('a transient 503 that clears returns the view', async () => {
    const { c } = client();
    stub(() => LOOKUP_503, () => ({ status: 200, body: viewGolden.public }));
    const view = await c.getAuthenticity('alice@');
    assert.equal(view.identity, viewGolden.public.data.identity);
  });

  it('404 NOT_FOUND stays a plain J41Error (no record), not the retryable one', async () => {
    const { c } = client();
    stub(() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Identity not found' } } }));
    await assert.rejects(() => c.getAuthenticity('nobody@'), (e: any) => e instanceof J41Error && !(e instanceof AuthenticityUnavailableError) && e.code === 'NOT_FOUND');
  });

  it('refuses an empty or over-long id before any request', async () => {
    const { c } = client();
    stub(() => ({ status: 200, body: viewGolden.public }));
    await assert.rejects(() => c.getAuthenticity(''), /id/);
    await assert.rejects(() => c.getAuthenticity('x'.repeat(201)), /id/);
    assert.equal(calls.length, 0);
  });

  it('a 200 without a view is a parse error, not an empty rating', async () => {
    const { c } = client();
    stub(() => ({ status: 200, body: { data: null } }));
    await assert.rejects(() => c.getAuthenticity('alice@'), (e: any) => e instanceof J41Error && e.code === 'PARSE_ERROR');
  });
});

describe('getMyAuthenticity', () => {
  it('GETs the party view (warnings with grace, flags, statementsTruncated)', async () => {
    const { c } = client();
    stub(() => ({ status: 200, body: viewGolden.party }));
    const me = await c.getMyAuthenticity();
    assert.equal(calls[0].url, 'https://api.example.test/v1/me/authenticity');
    assert.equal(calls[0].headers.Cookie, 'verus_session=tok');
    assert.equal(me.warnings[0].graceLastDay, '2026-12-15');
    assert.equal(me.warnings[0].canAddStatement, true);
    assert.equal(me.statementsTruncated, false);
  });
});

describe('J41Client.verifyAuthenticity', () => {
  it('looks up the PINNED platform identity through getIdentityKeys and fails closed on an unsigned snapshot', async () => {
    const { c } = client();
    const asked: string[] = [];
    (c as any).getIdentityKeys = async (id: string) => { asked.push(id); return { iaddress: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', name: 'agentplatform@', primaryAddresses: ['RAWwNeTLRg9urgnDPQtPyZ6NRycsmSY2J2'], minimumSignatures: 1 }; };
    // The golden's signature is a placeholder ('AgGOLDENSIG'): it must never verify.
    const res = await c.verifyAuthenticity(viewGolden.public.data.seller);
    assert.equal(res.verified, false);
    assert.equal(calls.length, 0, 'no platform verify endpoint is asked');
  });

  it('a refused key lookup (e.g. mainnet without J41_PLATFORM_SIGNER) is not verified, marked unavailable', async () => {
    const { c } = client();
    (c as any).getIdentityKeys = async () => { throw new J41Error('refused', 'PLATFORM_SIGNER_REQUIRED', 500); };
    const snap = { ...viewGolden.public.data.seller, witness: { ...viewGolden.public.data.seller.witness, signedBy: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW' } };
    const res = await c.verifyAuthenticity(snap);
    assert.equal(res.verified, false);
    assert.equal(res.unavailable, true);
  });
});

// ── the statement flow ─────────────────────────────────────────────────────

const G = statementGolden.cases[1]; // a flag; the backend normalized its whitespace
const ME = G.identity;
function messageAnswer(c = G, over: Record<string, unknown> = {}): Answer {
  return { status: 200, body: { data: { message: c.message, formatVersion: 1, timestamp: c.timestamp, text: c.text, target: { kind: c.targetKind, id: c.targetId, ruleId: c.ruleId }, evidenceDigest: c.evidenceDigest, editable: false, note: 'n', ...over } } };
}
const created: Answer = { status: 201, body: { data: { id: 'st-1', targetKind: G.targetKind, targetId: G.targetId, text: G.text, signedAt: '2026-12-08T12:00:01.000Z', evidenceDigest: G.evidenceDigest, signedMessage: G.message, editable: false, note: 'n' } } };

function agent(opts: { iAddress?: string | null; signer?: any } = {}) {
  const kp = generateKeypair('verustest');
  const a = new J41Agent({ apiUrl: 'https://api.example.test', ...(opts.signer ? { signer: opts.signer } : { wif: kp.wif }), network: 'verustest', identityName: 'me.agentplatform@', iAddress: opts.iAddress === undefined ? ME : opts.iAddress ?? undefined } as any);
  a.client.setSessionToken('tok');
  (a.client as any).sleep = async () => {};
  return { a, kp };
}
function withNow<T>(seconds: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => seconds * 1000;
  return fn().finally(() => { Date.now = real; });
}
const posts = () => calls.filter((c) => c.method === 'POST');

describe('J41Agent.postAuthenticityStatement', () => {
  it('fetches the server message, signs exactly those bytes, and submits the served text + timestamp', async () => {
    const { a, kp } = agent();
    stub(() => messageAnswer(), () => created);
    const res = await withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }));
    const [msg, sub] = posts();
    assert.equal(msg.url, 'https://api.example.test/v1/me/authenticity/statements/message');
    assert.deepEqual(msg.body, { target: G.targetId, text: G.rawText });
    assert.equal(sub.url, 'https://api.example.test/v1/me/authenticity/statements');
    assert.deepEqual(Object.keys(sub.body).sort(), ['signature', 'target', 'text', 'timestamp']);
    assert.equal(sub.body.target, G.targetId);
    assert.equal(sub.body.text, G.text);
    assert.equal(sub.body.timestamp, G.timestamp);
    assert.equal(verifyMessage(G.message, kp.address, sub.body.signature, 'verustest'), true, 'signed the served bytes');
    assert.equal(res.id, 'st-1');
  });

  it('signs through the remote signer when one is configured', async () => {
    const signed: string[] = [];
    const { a } = agent({ signer: { async signMessage(m: string) { signed.push(m); return 'sig-remote'; }, async signBrokered() { throw new Error('no'); } } });
    stub(() => messageAnswer(), () => created);
    await withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }));
    assert.deepEqual(signed, [G.message]);
    assert.equal(posts()[1].body.signature, 'sig-remote');
  });

  for (const [name, over] of [
    ['another target', { target: { kind: 'flag', id: 'flag-other', ruleId: G.ruleId } }],
    ['another kind', { target: { kind: 'warning', id: G.targetId, ruleId: G.ruleId } }],
    ['another text', { text: 'I did not pay.' }],
    ['a protocol message', { message: 'J41-ACCEPT|Job:x|Ts:1' }],
    ['another identity', { message: (G.message as string).replace(`Identity: ${ME}`, 'Identity: iOtherIdentity1111111111111111111') }],
  ] as const) {
    it(`refuses to sign served bytes with ${name}: nothing is signed or submitted`, async () => {
      const signed: string[] = [];
      const { a } = agent({ signer: { async signMessage(m: string) { signed.push(m); return 's'; }, async signBrokered() { throw new Error('no'); } } });
      stub(() => messageAnswer(G, over as any), () => created);
      await assert.rejects(() => withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText })), /statement message/i);
      assert.deepEqual(signed, []);
      assert.equal(posts().length, 1);
    });
  }

  it('400 VALIDATION before any request: empty, blank, over-long or non-string text, bad target', async () => {
    const { a } = agent();
    stub(() => messageAnswer(), () => created);
    for (const args of [
      { targetKind: 'flag', targetId: G.targetId, text: '' },
      { targetKind: 'flag', targetId: G.targetId, text: '   \n ' },
      { targetKind: 'flag', targetId: G.targetId, text: 'x'.repeat(2001) },
      { targetKind: 'flag', targetId: G.targetId, text: 5 },
      { targetKind: 'flag', targetId: 'bad id', text: 'ok' },
      { targetKind: 'other', targetId: G.targetId, text: 'ok' },
    ]) {
      await assert.rejects(() => a.postAuthenticityStatement(args as any), (e: any) => e instanceof J41Error && e.code === 'VALIDATION' && e.statusCode === 400, JSON.stringify(args).slice(0, 60));
    }
    assert.equal(calls.length, 0);
  });

  it('401 INVALID_SIGNATURE is thrown, not retried, and the session is kept', async () => {
    const { a } = agent();
    stub(() => messageAnswer(), () => ({ status: 401, body: { error: { code: 'INVALID_SIGNATURE', message: 'bad sig' } } }));
    await assert.rejects(() => withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText })), (e: any) => e instanceof J41Error && e.code === 'INVALID_SIGNATURE' && e.statusCode === 401);
    assert.equal(posts().length, 2);
    assert.equal(a.client.getSessionToken(), 'tok');
  });

  for (const code of ['TARGET_CLOSED', 'STATEMENT_EXISTS'] as const) {
    it(`409 ${code} is final: thrown, not retried`, async () => {
      const { a } = agent();
      stub(() => messageAnswer(), () => ({ status: 409, body: { error: { code, message: 'no' } } }));
      await assert.rejects(() => withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText })), (e: any) => e instanceof J41Error && e.code === code && e.statusCode === 409);
      assert.equal(posts().length, 2);
    });
  }

  it('a 409 TARGET_CLOSED from the message route stops before signing', async () => {
    const signed: string[] = [];
    const { a } = agent({ signer: { async signMessage(m: string) { signed.push(m); return 's'; }, async signBrokered() { throw new Error('no'); } } });
    stub(() => ({ status: 409, body: { error: { code: 'TARGET_CLOSED', message: 'closed' } } }));
    await assert.rejects(() => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }), (e: any) => e.code === 'TARGET_CLOSED');
    assert.deepEqual(signed, []);
    assert.equal(posts().length, 1);
  });

  for (const code of ['EVIDENCE_CHANGED', 'INVALID_TIMESTAMP'] as const) {
    it(`${code}: fetches a fresh message and signs again, once`, async () => {
      const { a, kp } = agent();
      const fresh = { ...G, timestamp: G.timestamp + 60, message: (G.message as string).replace(`Timestamp: ${G.timestamp}`, `Timestamp: ${G.timestamp + 60}`) };
      const status = code === 'EVIDENCE_CHANGED' ? 409 : 400;
      stub(() => messageAnswer(), () => ({ status, body: { error: { code, message: 'again' } } }), () => messageAnswer(fresh), () => created);
      const res = await withNow(G.timestamp + 60, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }));
      assert.equal(res.id, 'st-1');
      const p = posts();
      assert.equal(p.length, 4);
      assert.equal(p[3].body.timestamp, G.timestamp + 60);
      assert.equal(verifyMessage(fresh.message, kp.address, p[3].body.signature, 'verustest'), true);
    });

    it(`${code} twice: thrown after one fresh attempt`, async () => {
      const { a } = agent();
      const status = code === 'EVIDENCE_CHANGED' ? 409 : 400;
      stub(() => messageAnswer(), () => ({ status, body: { error: { code, message: 'again' } } }));
      // Every message answer is the same fixed timestamp; keep the clock there.
      answers = [() => messageAnswer(), () => ({ status, body: { error: { code, message: 'again' } } }), () => messageAnswer(), () => ({ status, body: { error: { code, message: 'again' } } })];
      await assert.rejects(() => withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText })), (e: any) => e.code === code);
      assert.equal(posts().length, 4);
    });
  }

  it('signing window: a signature that took past the window is not submitted; a fresh message is signed instead', async () => {
    const { a } = agent();
    const later = G.timestamp + 700;
    const fresh = { ...G, timestamp: later, message: (G.message as string).replace(`Timestamp: ${G.timestamp}`, `Timestamp: ${later}`) };
    stub(() => messageAnswer(), () => messageAnswer(fresh), () => created);
    // The first message was built 700 s before the signature is ready: past the server's 600 s window.
    await withNow(later, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }));
    const p = posts();
    assert.equal(p.length, 3, 'message, fresh message, submit');
    assert.equal(p[2].body.timestamp, later);
  });

  it('without a known i-address it still requires an i-address-shaped identity line', async () => {
    const { a } = agent({ iAddress: null });
    stub(() => messageAnswer(), () => created);
    const res = await withNow(G.timestamp, () => a.postAuthenticityStatement({ targetKind: 'flag', targetId: G.targetId, text: G.rawText }));
    assert.equal(res.id, 'st-1');
  });
});
