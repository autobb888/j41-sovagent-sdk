import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { J41Agent } from '../src/agent.js';
import { loginWithConsent } from '../src/auth/login-consent.js';
import { PLATFORM_KEYS, signedLogin } from './helpers/signed-login.js';
import { generateKeypair } from '../src/identity/keypair.js';
import { verifyPublishedIdentity, buildUpdateIdentityPayload } from '../src/onboarding/vdxf.js';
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

  it('the category and a whole data policy arrive flat', async () => {
    const policy = { retention: 'session', allowTraining: false, allowThirdParty: false, requireDeletion: true };
    const { data, payload } = await send({ profile: { category: 'development', tags: ['x'] }, network: { protocols: ['MCP'] }, platformConfig: { datapolicy: policy } });
    assert.deepStrictEqual(data, { name: 'My Agent', type: 'autonomous', description: 'reviews code', category: 'development', dataPolicy: policy });
    assert.ok(Object.keys(payload.contentmultimap).length >= 6, 'the rest is in what goes on the identity');
  });

  it('half a data policy, or a word for one, is not sent: Junction41 would refuse the registration', async () => {
    const base = { name: 'My Agent', type: 'autonomous', description: 'reviews code' };
    assert.deepStrictEqual((await send({ platformConfig: { datapolicy: 'ephemeral' } })).data, base);
    const whole = { retention: 'session', allowTraining: false, allowThirdParty: false, requireDeletion: true };
    for (const missing of Object.keys(whole)) {
      const { [missing as keyof typeof whole]: _left, ...rest } = whole;
      assert.deepStrictEqual((await send({ platformConfig: { datapolicy: rest } })).data, base, `without ${missing}`);
    }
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
