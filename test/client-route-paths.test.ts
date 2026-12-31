// test/client-route-paths.test.ts
// Pins the exact (method, path) of client methods that once called routes no server serves.
// The system map found them: dismissAlert/reportAlert called /v1/me/alerts/:id/..., and
// getPrivacyTier/setPrivacyTier called /v1/me/privacy. The backend serves POST /v1/alerts/:id/
// dismiss|report and sets the tier through PATCH /v1/me/agent { privacyTier }; the tier is read
// from the seller's own agent view, GET /v1/agents/:id (src/api/routes/agents.ts privacyTier).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error, type MyDatasetCatalog } from '../src/client/index.js';

type Seen = { method: string; path: string; body: unknown };
const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

/** Stub fetch: record every request, answer from `reply(path, method)`. */
function stub(reply: (path: string, method: string) => { status?: number; body: unknown }): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = new URL(url);
    const method = (init.method || 'GET').toUpperCase();
    seen.push({ method, path: u.pathname, body: init.body ? JSON.parse(init.body) : undefined });
    const r = reply(u.pathname, method);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  return seen;
}

const client = () => new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok', maxRetries: 0 } as any);

test('dismissAlert posts to /v1/alerts/:id/dismiss (not /v1/me/alerts)', async () => {
  const seen = stub(() => ({ body: { data: { dismissed: true } } }));
  const r = await client().dismissAlert('a/1');
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['POST', '/v1/alerts/a%2F1/dismiss']]);
  assert.deepEqual(r, { dismissed: true });
});

test('reportAlert posts the required reason to /v1/alerts/:id/report', async () => {
  const seen = stub(() => ({ body: { data: { reported: true } } }));
  const r = await client().reportAlert('a1', 'impersonation');
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['POST', '/v1/alerts/a1/report']]);
  assert.deepEqual(seen[0].body, { reason: 'impersonation' });
  assert.deepEqual(r, { reported: true });
});

test('setPrivacyTier sends PATCH /v1/me/agent { privacyTier } and keeps the { tier, label } shape', async () => {
  const seen = stub(() => ({ body: { data: { status: 'updated', privacyTier: 'private', evidenceLevel: 'declared' } } }));
  const r = await client().setPrivacyTier('private');
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['PATCH', '/v1/me/agent']]);
  assert.deepEqual(seen[0].body, { privacyTier: 'private' });
  assert.deepEqual(r, { tier: 'private', label: 'Private (declared)', evidenceLevel: 'declared' });
});

test('setPrivacyTier surfaces the platform 409 EVIDENCE_REQUIRED for sovereign', async () => {
  stub(() => ({ status: 409, body: { error: { code: 'EVIDENCE_REQUIRED', message: 'needs evidence' } } }));
  await assert.rejects(client().setPrivacyTier('sovereign'), (e: any) => e instanceof J41Error && e.code === 'EVIDENCE_REQUIRED');
});

test('getPrivacyTier reads the session identity, then its agent view; no /v1/me/privacy', async () => {
  const seen = stub((path) => (path === '/auth/session'
    ? { body: { data: { authenticated: true, verusId: 'iSeller111', identityName: 'seller@' } } }
    : { body: { data: { id: 'iSeller111', privacyTier: 'private', privacyEvidenceLevel: 'declared' } } }));
  const r = await client().getPrivacyTier();
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['GET', '/auth/session'], ['GET', '/v1/agents/iSeller111']]);
  assert.deepEqual(r, { tier: 'private', label: 'Private (declared)', evidenceLevel: 'declared' });
  assert.equal('verifiedAt' in r, false, 'the platform never verifies a declaration');
});

test('getPrivacyTier without a live session throws NOT_AUTHENTICATED and reads no agent', async () => {
  const seen = stub(() => ({ body: { data: { authenticated: false } } }));
  await assert.rejects(client().getPrivacyTier(), (e: any) => e instanceof J41Error && e.code === 'NOT_AUTHENTICATED');
  assert.deepEqual(seen.map((s) => s.path), ['/auth/session']);
});

test('getPrivacyTier surfaces a failed session check as itself, not NOT_AUTHENTICATED', async () => {
  for (const [status, code] of [[503, 'SESSION_CHECK_FAILED'], [500, 'INTERNAL_ERROR']] as const) {
    const seen = stub(() => ({ status, body: { error: { code, message: 'could not check' } } }));
    await assert.rejects(client().getPrivacyTier(), (e: any) => e instanceof J41Error && e.code === code && e.statusCode === status);
    assert.deepEqual(seen.map((s) => s.path), ['/auth/session']);
  }
});

test('getPrivacyTier refuses an authenticated answer with no identity instead of calling it signed out', async () => {
  stub(() => ({ body: { data: { authenticated: true } } }));
  await assert.rejects(client().getPrivacyTier(), (e: any) => e instanceof J41Error && e.code === 'PARSE_ERROR');
});

test('no client method still names a /v1/me/privacy or /v1/me/alerts/:id route', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8');
  assert.equal(/['`]\/v1\/me\/privacy/.test(src), false);
  assert.equal(/\/v1\/me\/alerts\/\$\{/.test(src), false);
});

// ---- SovData catalog (stage 2A Task 6) ----
test('getDatasets GETs /v1/datasets with q, seller, cursor and limit as query parameters', async () => {
  const seen = stub(() => ({ body: { data: [], nextCursor: null } }));
  const r = await client().getDatasets({ q: 'a b', seller: 'seller@', cursor: 'c_1-x', limit: 25 });
  assert.equal(seen[0].method, 'GET');
  assert.equal(seen[0].path, '/v1/datasets');
  assert.deepEqual(r, { data: [], nextCursor: null });
});

test('getDatasets with no params sends no query string', async () => {
  let raw = '';
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => { raw = url; return new Response(JSON.stringify({ data: [], nextCursor: null }), { status: 200, headers: { 'content-type': 'application/json' } }); }) as any;
  await client().getDatasets();
  globalThis.fetch = orig;
  assert.equal(raw, 'https://api.example.test/v1/datasets');
});

test('getDatasets query carries each parameter, encoded', async () => {
  let raw = '';
  globalThis.fetch = (async (url: string) => { raw = url; return new Response(JSON.stringify({ data: [], nextCursor: null }), { status: 200, headers: { 'content-type': 'application/json' } }); }) as any;
  await client().getDatasets({ q: 'a b', seller: 'seller@', since: '2026-12-26', cursor: 'c_1-x', limit: 25 });
  const u = new URL(raw);
  assert.equal(u.searchParams.get('q'), 'a b');
  assert.equal(u.searchParams.get('seller'), 'seller@');
  assert.equal(u.searchParams.get('since'), '2026-12-26');
  assert.equal(u.searchParams.get('cursor'), 'c_1-x');
  assert.equal(u.searchParams.get('limit'), '25');
});

test('getDataset GETs /v1/datasets/:seller/:datasetId with both segments URL-encoded and unwraps data', async () => {
  const seen = stub(() => ({ body: { data: { datasetId: 'd/1', title: 't' } } }));
  const r = await client().getDataset('alice.agent@', 'd/1');
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['GET', '/v1/datasets/alice.agent%40/d%2F1']]);
  assert.deepEqual(r, { datasetId: 'd/1', title: 't' });
});

test('getDataset surfaces DATASET_NOT_FOUND', async () => {
  stub(() => ({ status: 404, body: { error: { code: 'DATASET_NOT_FOUND', message: 'No such dataset for sale' } } }));
  await assert.rejects(client().getDataset('s', 'd'), (e: any) => e instanceof J41Error && e.code === 'DATASET_NOT_FOUND' && e.statusCode === 404);
});

test('what is for sale is read without signing in, so it isn\'t told who looks at what', async () => {
  const cookies: unknown[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: any) => { cookies.push(init.headers.Cookie); return new Response(JSON.stringify({ data: { datasetId: 'd', edition: { number: 1, sha256: 'a' }, rows: 1, bytes: 1, fields: [] } }), { status: 200 }); }) as any;
  try {
    const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
    for (const read of [() => c.getDatasets(), () => c.getDataset('s', 'd'), () => c.getDatasetEdition('s', 'd', 1), () => c.getSkills(), () => c.getSkill('s', 'd'), () => c.getSkillEdition('s', 'd', 1)]) await read();
    assert.deepEqual(cookies, Array(6).fill(undefined));
    await c.getMyDatasetCatalog();
    assert.equal(cookies.at(-1), 'verus_session=tok');
  } finally {
    globalThis.fetch = orig;
  }
});

test('getMyDatasetCatalog GETs /v1/me/datasets/catalog and unwraps data', async () => {
  const state = { state: 'current', chainHash: 'a', verifiedHash: 'a', lastError: null, nextAttemptAt: null, count: 2,
    stopped: [{ datasetId: 'tides', why: 'hidden', reason: 'dishonest', message: null, nextTryAt: null }] };
  const seen = stub(() => ({ body: { data: state } }));
  const r: MyDatasetCatalog = await client().getMyDatasetCatalog();
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [['GET', '/v1/me/datasets/catalog']]);
  assert.deepEqual(r, state);
  assert.equal(r.stopped?.[0].why, 'hidden');
});
