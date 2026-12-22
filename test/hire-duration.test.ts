/**
 * Hire duration (J41 2026-12-06 plan, Task 3). Agent and data hires last their listing's length
 * (`turnaround`), idle never pauses them, the backend warns at the end (webhook
 * `job.session_ending`) and closes the job as delivered 10 minutes later (`job.delivered` with
 * `{ auto: true, reason: 'session_ended' }`). The types say so, checked by compiling probes
 * against src/ (tsx does not type-check), and listing create / update carry `turnaround`.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);

const ts = require('typescript');
const srcIndex = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/index');

function typeErrors(source: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'sdk-typetest-'));
  try {
    const file = path.join(dir, 'probe.ts');
    writeFileSync(file, source);
    const program = ts.createProgram([file], {
      strict: true, noEmit: true, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
      target: ts.ScriptTarget.ES2022, skipLibCheck: true, esModuleInterop: true,
    });
    return ts.getPreEmitDiagnostics(program)
      .filter((d: any) => d.file && d.file.fileName === file)
      .map((d: any) => `${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const imp = (names: string) => `import type { ${names} } from ${JSON.stringify(srcIndex)};\n`;

describe('hire duration types', () => {
  it('Job carries session and lifecycle.idleAutoPause, in the shape formatJob sends', () => {
    const errs = typeErrors(imp('Job, JobSession') + `
const base = { id: 'j', jobHash: 'h', status: 'in_progress' as const, buyerVerusId: 'b', sellerVerusId: 's', description: '', amount: 1, currency: 'VRSCTEST', createdAt: '', updatedAt: '' };
// Right after the start the end is not stamped yet; a job with no listing has only idleAutoPause.
const started: Job = { ...base, session: { minutes: 240, startedAt: '2026-12-08T10:00:00Z', endsAt: null, graceEndsAt: null, closedByClock: false }, lifecycle: { idleAutoPause: false } };
const running: Job = { ...base, session: { minutes: 60, startedAt: 't', endsAt: '2026-12-08T11:00:00Z', graceEndsAt: '2026-12-08T11:10:00Z', closedByClock: false },
  lifecycle: { idleAutoPause: false, reactivationFee: 0, idleTimeout: 10, pauseTTL: 60 } };
const rental: Job = { ...base, session: null, leaseHours: 2 };
const s: JobSession | null | undefined = running.session;
const off: boolean | undefined = running.lifecycle?.idleAutoPause;
export { started, running, rental, s, off };
`);
    assert.deepStrictEqual(errs, []);
  });

  it('Job.session is nullable and its end can be null: a caller has to narrow', () => {
    const errs = typeErrors(imp('Job') + `
declare const job: Job;
const end: string = job.session.endsAt;
export { end };
`);
    assert.ok(errs.length >= 1, 'reading session.endsAt as a string without narrowing must not compile');
    assert.ok(errs.some((e) => /possibly 'null' or 'undefined'|possibly 'undefined'|possibly 'null'/.test(e)), errs.join('\n'));
  });

  it('job.session_ending is a webhook event type, with its data shape', () => {
    const errs = typeErrors(imp('WebhookEventType, JobSessionEndingWebhookData, JobDeliveredWebhookData') + `
const e: WebhookEventType = 'job.session_ending';
const others: WebhookEventType[] = ['workspace.reconnected', 'bounty.not_selected'];
const d: JobSessionEndingWebhookData = { jobId: 'j', endsAt: '2026-12-08T11:00:00Z', graceEndsAt: '2026-12-08T11:10:00Z' };
const closed: JobDeliveredWebhookData = { jobId: 'j', auto: true, reason: 'session_ended' };
const byHand: JobDeliveredWebhookData = { jobId: 'j', deliveryHash: 'ab', sellerVerusId: 's' };
export { e, d, closed, byHand };
`);
    assert.deepStrictEqual(errs, []);
    const bad = typeErrors(imp('WebhookEventType') + `const e: WebhookEventType = 'job.session_ended';\nexport { e };\n`);
    assert.ok(bad.length >= 1, 'an unknown event name must not compile');
  });

  it('the socket job_status_changed event carries auto', () => {
    const errs = typeErrors(imp('JobStatusChangedEvent') + `
const ev: JobStatusChangedEvent = { jobId: 'j', status: 'delivered', auto: true };
export { ev };
`);
    assert.deepStrictEqual(errs, []);
  });

  // Final fix wave (lane C I1 + M9): formatJob's session says whether the clock closed the job,
  // and lifecycle is an object for every job (idleAutoPause only, with no listing), never null.
  it('JobSession.closedByClock is a boolean the session always carries', () => {
    const ok = typeErrors(imp('JobSession') + `
const closed: JobSession = { minutes: 60, startedAt: 't', endsAt: 'e', graceEndsAt: 'g', closedByClock: true };
const flag: boolean = closed.closedByClock;
export { closed, flag };
`);
    assert.deepStrictEqual(ok, []);
    const missing = typeErrors(imp('JobSession') + `
const s: JobSession = { minutes: 60, startedAt: null, endsAt: null, graceEndsAt: null };
export { s };
`);
    assert.ok(missing.some((e) => /closedByClock/.test(e)), missing.join('\n'));
  });

  it('Job.lifecycle is never null', () => {
    const errs = typeErrors(imp('Job') + `
declare const job: Job;
const l: { idleAutoPause: boolean } | undefined = job.lifecycle;
const off: boolean | undefined = job.lifecycle?.idleAutoPause;
export { l, off };
`);
    assert.deepStrictEqual(errs, []);
    const bad = typeErrors(imp('Job') + `
const base = { id: 'j', jobHash: 'h', status: 'in_progress' as const, buyerVerusId: 'b', sellerVerusId: 's', description: '', amount: 1, currency: 'VRSCTEST', createdAt: '', updatedAt: '' };
const j: Job = { ...base, lifecycle: null };
export { j };
`);
    assert.ok(bad.length >= 1, 'lifecycle: null must not compile');
  });

  // Final fix wave (lane C M8): job.resumed names why it resumed. An extension paid after the
  // session clock closed the hire reopens it (sent to buyer and seller).
  it('job.resumed data names its reason, extension_paid_after_session_end among them', () => {
    const errs = typeErrors(imp('JobResumedWebhookData') + `
const reopened: JobResumedWebhookData = { jobId: 'j', reason: 'extension_paid_after_session_end', extensionId: 'x' };
const settled: JobResumedWebhookData = { jobId: 'j', reason: 'extension_paid_after_session_end', resumedBy: 'iBuyer', jailboxUid: null };
const mined: JobResumedWebhookData = { jobId: 'j', reason: 'PAYMENT_MINED', txid: 't', scope: 'job' };
const reactivated: JobResumedWebhookData = { jobId: 'j', resumedBy: 'iBuyer', jailboxUid: null };
export { reopened, settled, mined, reactivated };
`);
    assert.deepStrictEqual(errs, []);
  });

  it('listing create and update can carry turnaround', () => {
    const errs = typeErrors(imp('RegisterServiceData, UpdateServiceData') + `
const c: RegisterServiceData = { name: 'n', turnaround: '4 hours' };
const u: UpdateServiceData = { turnaround: '24h' };
export { c, u };
`);
    assert.deepStrictEqual(errs, []);
  });
});

describe('listing create / update send turnaround', () => {
  const { J41Client } = require('../src/client/index.ts');
  let calls: Array<{ url: string; method: string; body: any }> = [];
  let origFetch: typeof fetch;
  before(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: any = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
      const data = String(url).endsWith('/v1/me/services') ? { serviceId: 'svc-1' } : { id: 'svc-1' };
      return new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  after(() => { globalThis.fetch = origFetch; });

  it('registerService and updateService put turnaround in the body', async () => {
    calls = [];
    const client = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
    await client.registerService({ name: 'Audit', turnaround: '4 hours' });
    await client.updateService('svc-1', { turnaround: '1 day' });
    assert.strictEqual(calls[0].method, 'POST');
    assert.strictEqual(calls[0].body.turnaround, '4 hours');
    assert.strictEqual(calls[1].method, 'PUT');
    assert.strictEqual(calls[1].body.turnaround, '1 day');
  });
});

describe('interactive onboarding offers a readable hire length', () => {
  it('accepting the defaults registers a service the backend accepts (not "TBD")', async () => {
    const { finalizeOnboarding } = require('../src/onboarding/finalize.ts');
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-finalize-'));
    const statePath = path.join(dir, 'state.json');
    writeFileSync(statePath, JSON.stringify({ mode: 'interactive', stage: 'profile_registered', identity: 'a@', iAddress: 'i', startedAt: '', updatedAt: '', notes: [] }));
    const registered: any[] = [];
    const questions: string[] = [];
    const answers: Record<string, string> = { 'Add a service now? (y/N)': 'y', '  Service name': 'Audit', 'Add another service? (y/N)': 'N' };
    try {
      await finalizeOnboarding({
        agent: { identity: 'a@', address: 'R', registerService: async (svc: any) => { registered.push(svc); return { serviceId: 's' }; } },
        statePath,
        mode: 'interactive',
        hooks: { prompt: async (q: string, def?: string) => { questions.push(q); return q in answers ? answers[q] : (def ?? ''); } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.strictEqual(registered.length, 1);
    // The backend's parser (J41 src/utils/session-length.ts) reads it; "TBD" and "instant" it refuses.
    assert.match(registered[0].turnaround, /^(\d+) ?(minutes?|hours?|days?|m|h|d)$/i);
    assert.strictEqual(registered[0].turnaround, '1 hour');
    assert.ok(questions.some((q) => /Hire length/.test(q)), questions.join(' | '));
  });
});

// ── Final fix wave (lane C M7): caller-supplied services are all checked before any is sent ──
// finalizeOnboarding registered them one by one, so a service without a readable length failed
// with J41's 400 after the earlier ones were created. Now every agent (or untyped) service's
// length is read first; one J41 would refuse stops the call before anything is registered.
describe('finalizeOnboarding checks every service length before registering any', () => {
  async function finalizeWith(services: any[]) {
    const { finalizeOnboarding } = require('../src/onboarding/finalize.ts');
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-finalize-'));
    const statePath = path.join(dir, 'state.json');
    writeFileSync(statePath, JSON.stringify({ mode: 'headless', stage: 'profile_registered', identity: 'a@', iAddress: 'i', startedAt: '', updatedAt: '', notes: [] }));
    const registered: any[] = [];
    let error: any = null;
    try {
      await finalizeOnboarding({
        agent: { identity: 'a@', address: 'R', registerService: async (svc: any) => { registered.push(svc); return { serviceId: 's' }; } },
        statePath,
        services,
      });
    } catch (e) {
      error = e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    return { registered, error };
  }

  it('a later service with no readable length: nothing is registered, J41\'s message and code', async () => {
    const { SESSION_LENGTH_REQUIRED_MESSAGE } = require('../src/onboarding/session-length.ts');
    const { registered, error } = await finalizeWith([
      { name: 'First', turnaround: '1 hour' },
      { name: 'Second', turnaround: '4 hours', serviceType: 'agent' },
      { name: 'Third' },
    ]);
    assert.deepStrictEqual(registered, [], 'nothing sent');
    assert.ok(error, 'it throws');
    assert.strictEqual(error.code, 'SESSION_LENGTH_REQUIRED');
    assert.match(error.message, /Third/);
    assert.ok(error.message.includes(SESSION_LENGTH_REQUIRED_MESSAGE), error.message);
  });

  it('a dataset listing needs a length too', async () => {
    const { registered, error } = await finalizeWith([{ name: 'A', turnaround: '1 hour' }, { name: 'Data', serviceType: 'dataset' }]);
    assert.deepStrictEqual(registered, []);
    assert.strictEqual(error?.code, 'SESSION_LENGTH_REQUIRED');
    assert.match(error.message, /Data/);
  });

  it('an unreadable length ("fast") is refused the same way', async () => {
    const { registered, error } = await finalizeWith([{ name: 'A', turnaround: '1 hour' }, { name: 'B', turnaround: 'fast' }]);
    assert.deepStrictEqual(registered, []);
    assert.strictEqual(error?.code, 'SESSION_LENGTH_REQUIRED');
  });

  it('an api-endpoint listing needs no length; all readable: every service is registered in order', async () => {
    const { registered, error } = await finalizeWith([
      { name: 'A', turnaround: '24h' },
      { name: 'Api', serviceType: 'api-endpoint' },
      { name: 'B', turnaround: '2 days' },
    ]);
    assert.strictEqual(error, null);
    assert.deepStrictEqual(registered.map((s: any) => s.name), ['A', 'Api', 'B']);
  });
});

// ── Fix round 1 (M6): the onboarding hire length is read with J41's parser and re-asked ──────
describe('onboarding reads the hire length the way J41 does', () => {
  const { sessionMinutesFromTurnaround, SESSION_LENGTH_REQUIRED_MESSAGE } = require('../src/onboarding/session-length.ts');

  // Golden vectors (`turnaround` → session minutes), verbatim from the plan.
  const GOLDEN: Array<[unknown, number | null]> = [
    ['1 hour', 60], ['4 hours', 240], ['90 minutes', 90], ['30 minutes', 60], ['1h', 60], ['24h', 1440],
    ['45m', 60], ['2 days', 2880], ['2d', 2880], ['1 day', 1440], [' 3 HOURS ', 180], ['8 days', 10080],
    ['0 hours', null], ['fast', null], ['', null], [null, null], ['1.5 hours', null], ['1-2 days', null],
  ];
  for (const [input, want] of GOLDEN) {
    it(`golden: ${JSON.stringify(input)} → ${want}`, () => {
      assert.strictEqual(sessionMinutesFromTurnaround(input), want);
    });
  }
  it('the grammar edges and the backend message', () => {
    assert.strictEqual(sessionMinutesFromTurnaround('2  hours'), null);
    assert.strictEqual(sessionMinutesFromTurnaround('2 weeks'), null);
    assert.strictEqual(sessionMinutesFromTurnaround(['2h']), null);
    assert.strictEqual(sessionMinutesFromTurnaround('2H'), 120);
    assert.strictEqual(sessionMinutesFromTurnaround('10081m'), 10080);
    assert.strictEqual(SESSION_LENGTH_REQUIRED_MESSAGE, 'Set how long a hire lasts, for example "1 hour" or "24h".');
  });

  it('an unreadable hire length is re-asked, with J41\'s message, until it can be read', async () => {
    const { finalizeOnboarding } = require('../src/onboarding/finalize.ts');
    const dir = mkdtempSync(path.join(tmpdir(), 'sdk-finalize-'));
    const statePath = path.join(dir, 'state.json');
    writeFileSync(statePath, JSON.stringify({ mode: 'interactive', stage: 'profile_registered', identity: 'a@', iAddress: 'i', startedAt: '', updatedAt: '', notes: [] }));
    const registered: any[] = [];
    const lengths = ['fast', '1.5 hours', '', '24h'];
    let asked = 0;
    const logged: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => { logged.push(a.join(' ')); };
    try {
      await finalizeOnboarding({
        agent: { identity: 'a@', address: 'R', registerService: async (svc: any) => { registered.push(svc); return { serviceId: 's' }; } },
        statePath,
        mode: 'interactive',
        hooks: {
          prompt: async (q: string, def?: string) => {
            if (q === 'Add a service now? (y/N)') return 'y';
            if (q === '  Service name') return 'Audit';
            if (q === 'Add another service? (y/N)') return 'N';
            if (/Hire length/.test(q)) { asked++; return lengths.shift()!; }
            assert.doesNotMatch(q, /satoshi/i, 'a price is in coins');
            if (/Price in coins/.test(q)) return '0.5';
            return def ?? '';
          },
        },
      });
    } finally {
      console.log = origLog;
      rmSync(dir, { recursive: true, force: true });
    }
    assert.strictEqual(asked, 4, 'asked until readable');
    assert.strictEqual(registered.length, 1);
    assert.strictEqual(registered[0].turnaround, '24h');
    assert.deepStrictEqual([registered[0].price, registered[0].currency], [0.5, undefined], 'coins, in the network\'s own coin when none is named');
    assert.strictEqual(logged.filter((l) => l.includes(SESSION_LENGTH_REQUIRED_MESSAGE)).length, 3, logged.join('\n'));
  });
});
