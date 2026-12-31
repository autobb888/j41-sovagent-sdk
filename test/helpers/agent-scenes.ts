/**
 * What an agent sends, scene by scene, with the network, the clock and the random ids standing still.
 * test/fixtures/agent-requests.json was made with this from the agent of ebdde83, which held its key itself
 * (`npx tsx scripts/make-agent-requests.ts`), and is never made again: whatever holds the key, these requests stay.
 * agent-requests-9ae9314.json has the one scene that changed on purpose before the key holder came in: a registration sends only
 * what Junction41 keeps. It was made with this from the agent of 9ae9314, which held its key itself, and is never made again either.
 * agent-requests-own-lines.json has the two that changed when the agent began to build the line of a hire and of a review itself
 * (2.20.0): the currency goes along in the question, and the signed text is the whole line.
 * Since 2.21.0 the hire asks for SovGuard, which was on by itself before; the order names it now, and the signature is the same.
 * Since 2.24.0 createJob is only for data, a rented computer and a model, so it asks first what the listing is. The order is the same. And a bounty is only posted
 * with its signed line, which has a random number in it: test/bounty-agent.test.ts has that, with a key and with a holder of it.
 * agent-requests-receipts.json has the three that write a job record. Since 2.21.0 it is looked for in the history of the identity first,
 * and the result says so. The transactions are the same as before.
 * agent-requests-own-output.json has the identity updates once more, made with the builder of 2.20.0: up to then the output that they spend
 * held another identity than the one Junction41 gave beside it, and an update starts from that output now.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { J41Agent, type J41AgentConfig } from '../../src/agent';
import { txidOfRawhex } from '../../src/client/index';
import { keypairFromWIF } from '../../src/identity/keypair';
import { buildP2IDScript } from '../../src/tx/payment';
import { buildJobRequestMessage, buildReviewMessage } from '../../src/signing/messages';
import { VDXF_KEYS, makeSubDD, removeAndRewriteVdxfFields } from '../../src/onboarding/vdxf';
import { goldenWif } from './signing-goldens';
import { withOutput } from './spent-output';

const FIXTURES = join(__dirname, '..', 'fixtures');
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));

export const AGENT_REQUESTS_FILE = join(FIXTURES, 'agent-requests.json');
export const R = keypairFromWIF(goldenWif()).address;
export const ID = 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg'; // the identity of identity-raw.json
export const OTHER = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
const NOW_MS = 1765650000_000;
const JOB = {
  id: 'job-1', status: 'in_progress', jobHash: 'a1'.repeat(32), buyerVerusId: OTHER, sellerVerusId: ID, amount: 2.5, currency: 'VRSCTEST',
};
const statement = fixture('authenticity-statement-golden.json').cases.find((c: any) => c.name === 'warning-ascii');

const coin = (n: number, satoshis: number, address: string, script?: string) => ({ txid: n.toString(16).padStart(2, '0').repeat(32), vout: 0, satoshis, address, ...(script ? { script } : {}) });
const COINS = [coin(1, 150_000_000, R), coin(2, 90_000_000, R), coin(3, 120_000_000, ID, buildP2IDScript(ID).toString('hex'))];

/** What Junction41 says of all that lies at its addresses. A coin that is being spent counts until that has its block. */
export const balanceOf = (coins: Array<{ satoshis: number }>, waiting = 0) => {
  const satoshis = coins.reduce((sum, c) => sum + c.satoshis, waiting);
  return { data: { verusId: ID, balances: [{ currency: 'VRSCTEST', amount: satoshis / 1e8, satoshis }], addresses: [R, ID] } };
};

const content = (key: string, value: string) => ({ [key]: [makeSubDD(key, value)] });
const INBOX: Record<string, any> = {
  review: { status: 'pending', type: 'review', vdxfData: content(VDXF_KEYS.review.record, '{"rating":5}') },
  attestation: { status: 'pending', type: 'attestation', vdxfData: content(VDXF_KEYS.review.attestation, 'ab12') },
  record: { status: 'pending', type: 'job_record', senderVerusId: OTHER, jobHash: 'b2'.repeat(32), amount: 1, currency: 'VRSCTEST' },
  // Passes the gate and the size check, and breaks the build of whatever it is in.
  poison: { status: 'pending', type: 'review', vdxfData: { [VDXF_KEYS.review.record]: [{ __bad: 'x', nested: { deep: true } }] } },
};

export interface Sent { method: string; path: string; body: unknown }
export interface Played { sent: Sent[]; outcome: unknown; events: unknown[] }

function answer(method: string, path: string, body: any): unknown {
  const query = new URL(`http://x${path}`).searchParams;
  const at = path.split('?')[0];
  if (at === '/auth/session') return { data: { verusId: ID } };
  if (at === '/v1/onboard') return body.signature ? { status: 'pending', onboardId: 'o-1' } : { status: 'challenge', challenge: 'j41-onboard:4f3e2d', token: 't-1', identity: 'golden.agentplatform@' };
  if (at === '/v1/onboard/status/o-1') return { status: 'registered', identity: 'golden.agentplatform@', iAddress: ID };
  if (at === '/v1/me/jobs') return { data: [{ ...JOB, status: 'requested' }] };
  if (method === 'GET' && at === '/v1/jobs/job-1') return { data: JOB };
  const [timestamp, asked] = [Number(query.get('timestamp')), (name: string) => query.get(name) as string];
  if (at === '/v1/services/s-1') return { data: { id: 's-1', serviceType: 'dataset' } };
  if (at === '/v1/jobs/message/request') {
    return { data: { message: buildJobRequestMessage({ sellerVerusId: asked('sellerVerusId'), description: asked('description'), amount: asked('amount'), currency: asked('currency'), timestamp }) } };
  }
  if (at === '/v1/reviews/message') {
    return { data: { message: buildReviewMessage({ agentVerusId: asked('agentVerusId'), jobHash: asked('jobHash'), rating: Number(asked('rating')), message: asked('message'), timestamp }), timestamp } };
  }
  if (at.endsWith('/statements/message')) {
    return { data: { message: statement.message, text: statement.text, timestamp: statement.timestamp, target: { kind: statement.targetKind, id: statement.targetId, ruleId: statement.ruleId }, evidenceDigest: statement.evidenceDigest, textSha256: statement.textSha256 } };
  }
  if (at === '/v1/tx/info') return { data: { blockHeight: 1371134 } };
  if (at.startsWith('/v1/tx/utxos')) return { data: { utxos: COINS } };
  if (at === '/v1/me/identity/raw') {
    const { identityData } = fixture('identity-raw.json');
    identityData.identity.primaryaddresses = [R];
    identityData.identity.contentmultimap = content(VDXF_KEYS.agent.status, 'active');
    return { data: withOutput(identityData) };
  }
  if (at === '/v1/me/identity/history') return { data: { history: [] } };
  if (method === 'GET' && at.startsWith('/v1/me/inbox/')) return { data: { id: at.split('/').pop(), ...INBOX[at.split('/').pop() as string] } };
  if (at === '/v1/tx/broadcast') return { data: { txid: txidOfRawhex(body.rawhex) } };
  if (method === 'GET' && at.endsWith('/payment-address')) return { data: { address: OTHER } };
  return { data: { id: 'id-1', agentId: 'a-1', status: 'ok', inboxId: 'inbox-1', success: true } };
}

export type Scene = (agent: J41Agent, config: Partial<J41AgentConfig>) => Promise<unknown>;
const priv = (agent: J41Agent) => agent as any;

/** Texts, the login and the registration. */
export const TEXTS: Record<string, Scene> = {
  login: (a) => a.authenticate(),
  register: (a) => a.register('golden', 'verustest', { kind: 'agent' }),
  'register with Junction41': (a) => a.registerWithJ41({ name: 'golden', type: 'autonomous', description: 'made up', canary: false } as any),
  'platform status off': (a) => a.deactivate({ onChain: false, removeServices: false }),
  'platform status on': (a) => a.activate({ onChain: false }),
  accept: async (a) => {
    a.setHandler({ onJobRequested: async () => 'accept' } as any);
    priv(a).running = true;
    await priv(a).checkForJobs();
  },
  deliver: (a) => priv(a).autoDeliver('job-1'),
  'dispute answer': (a) => a.respondToDispute('job-1', { action: 'rework', reworkCost: 0, message: 'again' }),
  'rework accepted': (a) => a.acceptRework('job-1'),
  'dispute withdrawn': (a) => a.withdrawDispute('job-1'),
  hire: (a) => a.createJob({ serviceId: 's-1', sellerVerusId: OTHER, description: 'a page', amount: 2, sovguardEnabled: true } as any),
  completion: (a) => a.completeJob('job-1'),
  review: (a) => a.submitReview({ agentVerusId: OTHER, jobHash: JOB.jobHash, rating: 4, message: 'good' }),
  'bounty application': (a) => a.applyToBounty('b-1', 's-1', 'me'),
  attestation: (a) => a.attestDeletion('job-1', 'c-1', { createdAt: '2026-12-01T00:00:00.000Z', destroyedAt: '2026-12-02T00:00:00.000Z', dataVolumes: ['/data'] }),
  'attestation, mainnet named': (a) => a.attestDeletion('job-1', 'c-1', { createdAt: '2026-12-01T00:00:00.000Z', destroyedAt: '2026-12-02T00:00:00.000Z' }, 'verus'),
  'authenticity statement': (a) => {
    priv(a).iAddress = null; // resolved below, like an agent that knows only its name
    priv(a).ownIAddressForSigning = async () => statement.identity;
    return a.postAuthenticityStatement({ targetKind: statement.targetKind, targetId: statement.targetId, text: statement.rawText });
  },
};

/** Payments. */
export const PAYMENTS: Record<string, Scene> = {
  'to an R-address, from R': (a) => a.sendCurrency('RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3', 2, { sourceAddress: R }),
  'to an i-address, from i': (a) => a.sendCurrency(OTHER, 1, { sourceAddress: ID }),
  'from i, change to i': (a) => a.sendCurrency(OTHER, 1, { sourceAddress: ID, changeAddress: ID }),
  'from both': (a) => a.sendCurrency(OTHER, 3),
  'change to a stranger': (a) => a.sendCurrency(OTHER, 1, { changeAddress: OTHER }),
  'more than there is': (a) => a.sendCurrency(OTHER, 1000),
  'to the identity': (a) => a.transferFunds('to-identity', 0.5),
  'from the identity': (a) => a.transferFunds('to-r-address', 0.5),
  'to two': (a) => a.sendMultiPayment([{ address: OTHER, amount: 1 }, { address: R, amount: 0.05 }]),
  'two in a row': async (a) => [
    await a.sendMultiPayment([{ address: OTHER, amount: 1 }]),
    await a.sendCurrency(OTHER, 2.5), // needs the change of the first
  ],
};

/** Identity updates. */
export const WRITES: Record<string, Scene> = {
  'status through deactivate': (a) => a.deactivate({ removeServices: false }),
  authorities: (a) => a.setRevokeRecoverAuthorities(OTHER, OTHER),
  status: (a) => a.setOnChainStatus('inactive'),
  'a review': (a) => a.acceptReview('review'),
  'an attestation': (a) => a.acceptAttestationTuple('attestation'),
  'a job record': (a) => a.acceptJobRecord('record'),
  'a batch': (a) => a.acceptInboxBatch([{ id: 'review', type: 'review' }, { id: 'attestation', type: 'attestation' }, { id: 'record', type: 'job_record' }]),
  'a batch with a bad one': (a) => a.acceptInboxBatch([{ id: 'attestation', type: 'attestation' }, { id: 'poison', type: 'review' }, { id: 'record', type: 'job_record' }]),
  'profile fields': (a, { wif, keyHolder }: any) => removeAndRewriteVdxfFields({
    agent: a, identityName: 'golden.agentplatform@', fieldsToUpdate: { description: 'made up' }, chain: 'verustest', ...(keyHolder ? { keyHolder } : { wif }),
  } as any),
};

export const SCENES: Record<string, Scene> = { ...TEXTS, ...PAYMENTS, ...WRITES };

/**
 * Plays one scene, a stored one by its name or another, with an agent made from `config`, and gives what it sent, what came out and what it told its
 * listeners. `answers`: what Junction41 says instead, by method and path.
 */
export async function play(scene: string | Scene, config: Partial<J41AgentConfig>, answers: Record<string, unknown> = {}): Promise<Played> {
  const crypto = require('node:crypto');
  const real = { fetch: globalThis.fetch, now: Date.now, uuid: crypto.randomUUID, log: console.log, warn: console.warn, error: console.error };
  const sent: Sent[] = [];
  const events: unknown[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const path = String(url).replace('https://api.example.test', '');
    const method = init.method ?? 'GET';
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    // Asked beside a hire since 2.22, unsigned and once an hour: which forms still count (test/form-ends.test.ts has it). And since 2.24.0 what the listing is.
    // And since 2.27.0 the balance, where a send found too few coins (test/coins-that-wait.test.ts).
    if (path !== '/v1/version' && path !== '/v1/services/s-1' && path !== '/v1/me/balance') sent.push({ method, path, body: body ?? null });
    const said = answers[`${method} ${path.split('?')[0]}`] ?? (path === '/v1/me/balance' ? balanceOf((answers['GET /v1/tx/utxos'] as any)?.data.utxos ?? COINS) : answer(method, path, body));
    return new Response(JSON.stringify(said), {
      status: 200, headers: { 'content-type': 'application/json', ...(path === '/auth/consent/verify' ? { 'set-cookie': 'verus_session=tok; Path=/' } : {}) },
    });
  }) as any;
  Date.now = () => NOW_MS;
  crypto.randomUUID = () => '00000000-0000-4000-8000-000000000041';
  console.log = console.warn = console.error = () => {};
  try {
    const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'golden.agentplatform@', iAddress: ID, ...config });
    (agent.client as any).sleep = async () => {};
    // The stored requests are older than the look at the sign-in request (2.21.0), which test/login-request.test.ts has.
    agent.client.getConsentChallenge = (async () => {
      sent.push({ method: 'GET', path: '/auth/consent/challenge', body: null });
      return { challengeId: 'c-1', challengeHash: 'b3'.repeat(32) };
    }) as any;
    const emit = agent.emit.bind(agent);
    agent.emit = ((event: string, ...args: unknown[]) => { events.push([event, ...args.map((v) => (v instanceof Error ? v.message : v))]); return emit(event, ...args); }) as any;
    let outcome: unknown;
    try {
      outcome = { gives: await (typeof scene === 'string' ? SCENES[scene] : scene)(agent, config) ?? null };
    } catch (e) {
      outcome = { throws: (e as Error).message };
    }
    return JSON.parse(JSON.stringify({ sent, outcome, events }));
  } finally {
    globalThis.fetch = real.fetch;
    Date.now = real.now;
    crypto.randomUUID = real.uuid;
    Object.assign(console, { log: real.log, warn: real.warn, error: real.error });
  }
}

/** A key that can't be read. Where it shows today, it has to show after. */
export const BAD_KEY = 'not-a-key';

export type AgentRequests = Record<'withKey' | 'withoutKey' | 'withBadKey', Record<string, Played>>;
export const readAgentRequests = (): AgentRequests => {
  const made: AgentRequests[] = ['agent-requests.json', 'agent-requests-9ae9314.json', 'agent-requests-own-lines.json', 'agent-requests-receipts.json',
    'agent-requests-own-output.json'].map(fixture);
  const latest = (part: keyof AgentRequests) => Object.assign({}, ...made.map((of) => of[part]));
  return { withKey: latest('withKey'), withoutKey: latest('withoutKey'), withBadKey: latest('withBadKey') };
};
