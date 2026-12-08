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
const started: Job = { ...base, session: { minutes: 240, startedAt: '2026-12-08T10:00:00Z', endsAt: null, graceEndsAt: null }, lifecycle: { idleAutoPause: false } };
const running: Job = { ...base, session: { minutes: 60, startedAt: 't', endsAt: '2026-12-08T11:00:00Z', graceEndsAt: '2026-12-08T11:10:00Z' },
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
