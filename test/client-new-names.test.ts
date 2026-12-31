// What Junction41 says and takes since the names have five parents: through the client, the version and the agent.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent, RegistrationTimeoutError } from '../src/agent.js';
import { clearBackendFeatureCache, fetchBackendVersion, nextName } from '../src/backend-features.js';
import { J41Client, J41Error } from '../src/client/index.js';
import { PARENTS, keyAddress } from '../src/keys/index.js';
import { goldenWif } from './helpers/signing-goldens';
import { ID, play } from './helpers/agent-scenes';

const origFetch = globalThis.fetch;
beforeEach(() => clearBackendFeatureCache());
afterEach(() => { globalThis.fetch = origFetch; });

const keyParent = (kind: string) => PARENTS.find((p) => p.kind === kind)!.verustest;
type Answer = { status?: number; body: unknown };
/** Answers in turn, the last one again and again. `asked` has each request as [method, address, body]. */
function client(...answers: Answer[]) {
  const asked: unknown[][] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const a = answers[Math.min(asked.length, answers.length - 1)];
    asked.push([init.method, url.replace('https://api.example.test', ''), ...(init.body ? [JSON.parse(init.body)] : [])]);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return { c, asked };
}
const refused = (status: number, code: string, beside = {}) => ({ status, body: { error: { code, message: 'm', ...beside } } });

test('one name below several parents: `kinds` in the place of `kind`, in both steps, and what became of each', async () => {
  const names = [{ kind: 'data', identity: 'alice.sovdata@', status: 'accepted', onboardId: 'o1' }, { kind: 'agent', identity: 'alice.sovagent@', status: 'refused', code: 'NAME_TAKEN', message: 'taken' }];
  const { c, asked } = client({ body: { status: 'accepted', onboardId: 'o1', identity: 'alice.sovdata@', names } });
  assert.deepEqual((await c.onboard('alice', 'R1', '02aa', ['data', 'agent'])).names, names);
  const signature = Buffer.alloc(65, 1).toString('base64');
  await c.onboardWithSignature('alice', 'R1', '02aa', 'c', 't', signature, ['data', 'agent']);
  await c.onboard('alice', 'R1', '02aa', 'data', 'g1');
  const who = { name: 'alice', address: 'R1', pubkey: '02aa' };
  assert.deepEqual(asked.map(([, , body]) => body), [{ ...who, kinds: ['data', 'agent'] }, { ...who, challenge: 'c', token: 't', signature, kinds: ['data', 'agent'] }, { ...who, kind: 'data', guestId: 'g1' }]);
  await assert.rejects(client(refused(409, 'NO_NAME_FREE', { names })).c.onboard('alice', 'R1', '02aa', ['data']), (e: any) => e instanceof J41Error && e.code === 'NO_NAME_FREE' && (e.details as any).names.length === 2);
});

test('a registration that waits is no failure: it goes on being asked for, and who gives up reads why', async () => {
  const waits = { status: 'pending', waits: 'coins', message: 'Your registration waits and goes on by itself.' };
  const goesOn = client({ body: waits }, { body: { status: 'registered', identity: 'alice.sovdata@', iAddress: ID } });
  assert.equal((await goesOn.c.pollOnboardStatus('o1', 3, 0)).iAddress, ID);
  await assert.rejects(client({ body: waits }).c.pollOnboardStatus('o1', 2, 0), { code: 'ONBOARD_TIMEOUT', message: waits.message });
  await assert.rejects(client({ body: { status: 'pending' } }).c.pollOnboardStatus('o1', 2, 0), { code: 'ONBOARD_TIMEOUT', message: 'Registration timeout' });
});

test('J41Agent.register takes several kinds: the agent is the main name, and every name is in the answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [
    { status: 'committing', names: [{ kind: 'data', identity: 'golden.sovdata@', status: 'committing', onboardId: 'o1' }, { kind: 'agent', identity: 'golden.sovagent@', status: 'pending', onboardId: 'o2' }] },
    { status: 'registered', kind: 'data', identity: 'golden.sovdata@', iAddress: ID, names: [{ kind: 'data', identity: 'golden.sovdata@', status: 'registered', onboardId: 'o1' }, { kind: 'agent', identity: 'golden.sovagent@', status: 'pending', onboardId: 'o2' }] },
    { status: 'registered', kind: 'data', identity: 'golden.sovdata@', iAddress: ID, names: [{ kind: 'data', identity: 'golden.sovdata@', status: 'registered', onboardId: 'o1' }, { kind: 'agent', identity: 'golden.sovagent@', status: 'failed', onboardId: 'o2' }, { kind: 'skill', identity: 'golden.sovskill@', status: 'refused', code: 'NAME_TAKEN' }] },
  ];
  const run = async (opts: object, statuses: object[]) => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.test', wif: goldenWif() });
    const sent: any[] = [];
    let i = 0;
    Object.assign(agent.client, {
      onboard: async (...args: unknown[]) => { sent.push(args[3]); return { status: 'challenge', challenge: 'c', token: 't', identity: 'golden.sovdata@' }; },
      onboardWithSignature: async (...args: unknown[]) => { sent.push(args[6]); return { status: 'accepted', onboardId: 'o1' }; },
      onboardStatus: async () => statuses[Math.min(i++, statuses.length - 1)],
    });
    let isOver = false;
    const done = agent.register('golden', 'verustest', opts as any).finally(() => { isOver = true; });
    done.catch(() => {});
    while (!isOver) { t.mock.timers.tick(10_000); await new Promise((r) => setImmediate(r)); }
    return { sent, asked: i, agent, gives: await done };
  };
  const { sent, asked, agent, gives } = await run({ kinds: ['data', 'agent', 'skill'] }, answers);
  assert.deepEqual(sent, [['data', 'agent', 'skill'], ['data', 'agent', 'skill']]);
  assert.equal(asked, 3, 'until none of them is on its way any more');
  assert.deepEqual(gives, { identity: 'golden.sovdata@', iAddress: ID, kind: 'data', names: answers[2].names });
  assert.equal(agent.identity, 'golden.sovdata@');
  await assert.rejects(run({ kind: 'data', kinds: ['data'] }, answers), { code: 'VALIDATION_ERROR' });
  // Junction41 has nothing to pay with for longer than anybody waits here.
  await assert.rejects(run({ kinds: ['data'] }, [{ status: 'pending', waits: 'tokens', message: 'It goes on by itself.' }]),
    (e: any) => e instanceof RegistrationTimeoutError && e.waits === 'tokens' && e.onboardId === 'o1' && e.identityName === 'golden.sovdata@' && e.message.startsWith('It goes on by itself.'));
  await assert.rejects(run({ kind: 'data' }, [{ status: 'pending' }]), (e: any) => e instanceof RegistrationTimeoutError && e.waits === undefined && e.message.startsWith('Registration timed out'));
});

test('one kind gives the answer of before, without `names`', async () => {
  const played = await play((a) => a.register('golden', 'verustest', { kind: 'data' }), { wif: goldenWif() });
  assert.deepEqual((played.outcome as any).gives, { identity: 'golden.agentplatform@', iAddress: ID, kind: 'data' });
});

test('the name that somebody would get now is the one that Junction41 says to this very program', async () => {
  const seen: any[] = [];
  const kinds = { agent: { parent: 'sovagent@', open: true }, model: { parent: 'sovmodel@', open: false } };
  const says = (more: object) => (async (_url: string, init: any) => { seen.push(new Headers(init.headers).get('x-j41-client')); return new Response(JSON.stringify({ version: '1', commit: 'c', features: [], ...more })); }) as unknown as typeof fetch;
  const rulesFiles = { sha256: 'ab'.repeat(32), onChain: [] };
  const now = await fetchBackendVersion('https://a.example', says({ hosting: { kinds }, rulesFiles }));
  assert.deepEqual([now?.hosting?.kinds, now?.rulesFiles], [kinds, rulesFiles]);
  assert.match(seen[0], /^sovagent-sdk\/\d+\.\d+\.\d+$/, 'the parent depends on who asks');
  assert.deepEqual(await nextName('https://a.example', ' Alice@ ', 'agent'), { identity: 'alice.sovagent@', open: true });
  assert.deepEqual(await nextName('https://a.example', 'alice', 'model'), { identity: 'alice.sovmodel@', open: false });
  assert.equal(await nextName('https://a.example', 'alice', 'skill'), null, 'it says nothing of this kind');
  assert.equal(await nextName('https://a.example', 'alice.sovdata@', 'agent'), null, 'a whole name stands where it stands');
  assert.equal(await nextName('https://old.example', 'alice', 'agent', says({})), null, 'an older one says nothing of any');
});

test('an account by its VerusID, and what its phone can write about it', async () => {
  const account = { id: ID, name: 'alice.agentplatform@', page: { name: null, tagline: 'Hello' }, sells: null, sovguard: 'unreadable' };
  const { c, asked } = client({ body: { data: account } });
  assert.deepEqual(await c.getAccount('alice.agentplatform@'), account);
  await c.requestIdentityUpdate({ kind: 'account_page', page: { tagline: 'Hello' } });
  await c.requestIdentityUpdate({ kind: 'account_page', page: null });
  await c.requestIdentityUpdate({ kind: 'account_sovguard', sovguard: 'junction41' });
  await c.getIdentityUpdateRequest('q/1');
  assert.deepEqual(asked, [
    ['GET', '/v1/accounts/alice.agentplatform%40'], ['POST', '/v1/me/identity/update-request', { kind: 'account_page', page: { tagline: 'Hello' } }],
    ['POST', '/v1/me/identity/update-request', { kind: 'account_page', page: null }], ['POST', '/v1/me/identity/update-request', { kind: 'account_sovguard', sovguard: 'junction41' }],
    ['GET', '/v1/me/identity/update-request/q%2F1'],
  ]);
  await assert.rejects(client(refused(404, 'NOT_FOUND')).c.getAccount(ID), { code: 'NOT_FOUND', statusCode: 404 });
});

test('listings by language, a name by its kind, and the keys because of which nobody can hire', async () => {
  const { c, asked } = client({ body: { data: { refreshed: true, agent: true, services: true, refused: [{ key: 'listing.displayname', field: null }] } } });
  await c.getServices({ speaks: ['pt', 'en'] });
  await c.getServices({ speaks: 'pt-BR', q: 'x' });
  await c.getAgentServices('a@', { speaks: ['pt'] });
  await c.getAgentServices('a@');
  await c.getMyServices({ speaks: ['pt'] });
  await c.getMyServices();
  await c.checkAgentName('alice', 'skill');
  await c.checkAgentName('alice');
  assert.deepEqual(asked.map(([, address]) => address), [
    '/v1/services?speaks=pt%2Cen', '/v1/services?q=x&speaks=pt-BR', '/v1/services/agent/a%40?speaks=pt', '/v1/services/agent/a%40', '/v1/me/services?speaks=pt', '/v1/me/services',
    '/v1/agents/check-name/alice?kind=skill', '/v1/agents/check-name/alice',
  ]);
  assert.deepEqual((await c.refreshAgent('a@')).refused, [{ key: 'listing.displayname', field: null }]);
});

test('only ALREADY_EXISTS is a sovagent that is registered: another 409 is a refusal, and nothing is given out to write', async () => {
  const register = async (code: string) => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.test', wif: goldenWif(), identityName: 'alice.sovdata@' });
    agent.login = async () => {};
    Object.assign(agent.client, { getChainInfo: async () => ({ blockHeight: 1200 }), registerAgent: async () => { throw new J41Error('m', code, 409); } });
    const given: unknown[] = [];
    agent.on('vdxf:payload', (p) => { given.push(p); });
    return agent.registerWithJ41({ name: 'Weather', type: 'tool', description: 'Weather', canary: false }).then((done) => ({ done, given: given.length }), (e) => ({ code: e.code, given: given.length }));
  };
  assert.deepEqual(await register('ALREADY_EXISTS'), { done: { agentId: 'existing' }, given: 1 });
  for (const code of ['NAME_NOT_OURS', 'IDENTITY_NOT_INDEXED', 'IDENTITY_CHANGED']) assert.deepEqual(await register(code), { code, given: 0 });
});

test('an agent that knows only its i-address learns from the chain what it sells', async () => {
  const start = (identity: unknown, seen?: any) => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: ID, iAddress: ID, wif: goldenWif() });
    (agent as any).login = async () => {};
    const sent: any[] = [], given: any[] = [];
    Object.assign(agent.client, { getChainInfo: async () => ({ blockHeight: 1200 }), getIdentityRaw: async () => ({ data: { identity } }), registerAgent: async (body: unknown) => { sent.push(body); return { agentId: 'a1' }; } });
    agent.on('vdxf:payload', (p) => { given.push(p); });
    return { sent, given, done: agent.registerWithJ41({ name: 'Weather', canary: false }, seen) };
  };
  const below = (parent: string) => ({ identityaddress: ID, name: 'weather', parent, contentmultimap: {} });
  const seller = start(below(keyParent('data')));
  assert.deepEqual(await seller.done, { agentId: 'a1' });
  assert.deepEqual(seller.sent.map((b) => [b.verusId, b.data]), [[ID, { name: 'Weather' }]]);
  assert.deepEqual(seller.given[0].contentmultimap[keyAddress('listing.kind', 'verustest')], [Buffer.from('data').toString('hex')]);
  assert.deepEqual([seller.given[0].updatePayload.name, seller.given[0].updatePayload.parent], ['weather', keyParent('data')]);

  const seen = start(undefined, { identity: below(keyParent('data')) });
  assert.deepEqual(await seen.done, { agentId: 'a1' }, 'what the caller has just read isn\'t asked for again');

  const other = start(below('iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'));
  await assert.rejects(other.done, { code: 'VALIDATION_ERROR' }); // there a type is needed
  for (const said of [undefined, {}, { ...below(keyParent('data')), identityaddress: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq' }]) {
    const unread = start(said);
    await assert.rejects(unread.done, { code: 'IDENTITY_UNREAD' });
    assert.deepEqual([unread.sent, unread.given], [[], []]);
  }
});
