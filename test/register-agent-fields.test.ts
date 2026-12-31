import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { J41Agent } from '../src/agent.js';
import { loginWithConsent } from '../src/auth/login-consent.js';
import { PLATFORM_KEYS, signedLogin } from './helpers/signed-login.js';
import { generateKeypair } from '../src/identity/keypair.js';
import { sellerContent } from '../src/account/index.js';
import { keyAddress } from '../src/keys/index.js';
import { VDXF_KEYS, verifyPublishedIdentity, buildUpdateIdentityPayload } from '../src/onboarding/vdxf.js';
const require = createRequire(import.meta.url);

const { wif } = generateKeypair('verustest');

describe('registerWithJ41 sends what Junction41 keeps, under the names that it reads', () => {
  const send = async (data: Record<string, unknown>) => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif, identityName: 'a.agentplatform@' }) as any;
    agent.login = async () => {};
    let body: any;
    agent._client.registerAgent = async (b: any) => { body = JSON.parse(JSON.stringify(b)); return { agentId: 'a1' }; };
    let payload: any;
    agent.on('vdxf:payload', (p: any) => { payload = p; });
    await agent.registerWithJ41({ name: 'My Agent', type: 'autonomous', description: 'reviews code', canary: false, ...data });
    return { data: body.data, payload };
  };

  it('the category arrives flat, and nothing about data: Junction41 takes no such declaration any more', async () => {
    const policy = { retention: 'session', allowTraining: false, allowThirdParty: false, requireDeletion: true };
    const { data, payload } = await send({ profile: { category: 'development', tags: ['x'] }, network: { protocols: ['MCP'] }, platformConfig: { datapolicy: policy } });
    assert.deepStrictEqual(data, { name: 'My Agent', type: 'autonomous', description: 'reviews code', category: 'development' });
    assert.ok(Object.keys(payload.contentmultimap).length >= 6, 'the rest is in what goes on the identity');
  });
});

describe('a name below one of the five parents', () => {
  let body: any;
  const send = async (data: Record<string, unknown>, identityName = 'alice.sovdata@', isThere = false) => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif, identityName }) as any;
    const asked: string[] = [];
    agent.login = async () => {};
    agent._client.getChainInfo = async () => { asked.push('height'); return { blockHeight: 1200 }; };
    agent._client.registerAgent = async (b: any) => { asked.push('register'); body = JSON.parse(JSON.stringify(b)); if (isThere) throw Object.assign(new Error('there'), { statusCode: 409, code: 'ALREADY_EXISTS' }); return { agentId: 'a1' }; };
    let payload: any;
    agent.on('vdxf:payload', (p: any) => { payload = p; });
    const done = agent.registerWithJ41({ name: 'Weather', type: 'tool', description: 'Weather of every day', canary: false, ...data });
    return done.then(() => ({ payload, asked }), (error: unknown) => ({ payload, asked, error }));
  };
  const offer = { v: 1, id: 'weather', name: 'Weather', status: 'active', data: { catalog: 'ab'.repeat(32) } } as const;

  it('gets what such a seller writes, and nothing of the older form', async () => {
    const { payload, asked } = await send({
      payAddress: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', network: { endpoints: ['https://seller.example'], capabilities: ['x'], protocols: ['MCP'] }, profile: { tags: ['weather'], website: 'https://example.org', category: 'development', avatar: 'https://example.org/a.png' },
      models: ['m-1'], markup: 5, session: { duration: 600 }, platformConfig: { kind: 'data' }, offers: [offer],
    });
    assert.deepStrictEqual(asked, ['height', 'register']);
    assert.deepStrictEqual(body.data, { name: 'Weather', description: 'Weather of every day' });
    assert.deepStrictEqual(payload.contentmultimap, sellerContent({
      parent: 'alice.sovdata@', since: 1200, status: 'active', name: 'Weather', description: 'Weather of every day', payaddress: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', program: 'https://seller.example', tags: ['weather'], website: 'https://example.org', offers: [offer],
    }, 'verustest'));
    assert.deepStrictEqual([payload.updatePayload.name, payload.updatePayload.parent], ['alice', 'sovdata']);
  });

  it('is not registered with something that can\'t stand there', async () => {
    const { asked, error, payload } = await send({ network: { endpoints: ['http://seller.example'] } });
    assert.deepStrictEqual([asked, (error as any).code, (error as any).key, payload], [['height'], 'ACCOUNT_REFUSED', 'listing.endpoints', undefined]);
  });

  it('gets no new listing.since and no status when Junction41 has it already: that would cut off every offer, or open what was closed', async () => {
    const { payload } = await send({ network: { endpoints: ['https://seller.example'] } }, 'alice.sovdata@', true);
    assert.deepStrictEqual(payload.contentmultimap, sellerContent({ parent: 'alice.sovdata@', name: 'Weather', description: 'Weather of every day', program: 'https://seller.example' }, 'verustest'));
    for (const name of ['listing.since', 'listing.status']) assert.ok(!(keyAddress(name, 'verustest') in payload.contentmultimap), name);
  });

  it('needs only a name; one below agentplatform@ needs a type and a description too', async () => {
    const { payload } = await send({ type: undefined, description: undefined });
    assert.deepStrictEqual(body.data, { name: 'Weather' });
    assert.deepStrictEqual(payload.contentmultimap, sellerContent({ parent: 'alice.sovdata@', since: 1200, status: 'active', name: 'Weather' }, 'verustest'));
    for (const left of ['type', 'description']) {
      const { asked, error } = await send({ [left]: undefined }, 'alice.agentplatform@');
      assert.deepStrictEqual([asked, (error as any).code], [[], 'VALIDATION_ERROR'], left);
    }
  });

  it('and one below agentplatform@ goes on as before, without a question', async () => {
    const { payload, asked } = await send({}, 'alice.agentplatform@');
    assert.deepStrictEqual(asked, ['register']);
    assert.ok(VDXF_KEYS.agent.type in payload.contentmultimap);
  });
});

describe('loginWithConsent', () => {
  it('gives the session token, which Junction41 sends as a cookie', async (t) => {
    const answer = (data: unknown, cookie?: string) => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json', ...(cookie ? { 'set-cookie': cookie } : {}) } });
    let cookie: string | undefined = 'verus_session=abc.sig; Path=/; HttpOnly';
    t.mock.method(globalThis, 'fetch', async (url: any) => (String(url).includes('/challenge') ? answer(signedLogin('https://api.example.com'))
      : String(url).endsWith('/keys') ? answer(PLATFORM_KEYS)
      : answer({ success: true, identityAddress: 'iMe', identityName: 'me', expiresAt: 'later' }, cookie)));
    assert.deepStrictEqual(await loginWithConsent('https://api.example.com', wif, 'me@'),
      { success: true, identityAddress: 'iMe', identityName: 'me', expiresAt: 'later', sessionToken: 'abc.sig' });
    cookie = undefined;
    await assert.rejects(loginWithConsent('https://api.example.com', wif, 'me@'), /no session cookie/);
  });
});

describe('verifyPublishedIdentity', () => {
  const expectedPayload = buildUpdateIdentityPayload('a.agentplatform@', { k: ['v'] });
  const identity = (parent?: string) => ({ name: 'a', parent, contentmultimap: { k: ['v'] } });

  it('takes the parent as a node gives it: an i-address, on either network', () => {
    for (const parent of ['agentplatform', 'AgentPlatform@', 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', 'iFUxTWZJYmsGwBe6cE8zWvb8MsDndYygeJ']) {
      assert.deepStrictEqual(verifyPublishedIdentity({ identity: identity(parent), expectedPayload }), { ok: true, errors: [] }, parent);
    }
  });

  it('another parent, or none, is a mismatch', () => {
    for (const parent of ['other', 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', undefined]) {
      assert.deepStrictEqual(verifyPublishedIdentity({ identity: identity(parent), expectedPayload }).errors, ['parent mismatch'], String(parent));
    }
  });
});

describe('the command line asks for a listing that Junction41 takes', () => {
  it('a price in coins, and a length that can be read', async () => {
    const { collectServices } = require('../bin/j41.js');
    const asked: string[] = [];
    const answers = ['y', 'Review', '', '', '0.5', '', 'TBD', '24h', 'y', 'Audit', '', '', 'five', '5', 'bridge.vETH', '', 'n'];
    const services = await collectServices(async (q: string) => { asked.push(q); return answers.shift() ?? 'n'; });
    assert.deepStrictEqual(services, [
      { name: 'Review', description: undefined, category: 'general', price: 0.5, currency: undefined, turnaround: '24h' },
      { name: 'Audit', description: undefined, category: 'general', price: 5, currency: 'bridge.vETH', turnaround: '1 hour' },
    ]);
    assert.strictEqual(asked.some((q) => /satoshi/i.test(q)), false);
  });
});
