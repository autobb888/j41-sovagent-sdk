/** Before it signs in, the SDK looks where the answer goes and who asks. All three ways to sign in, against a server on this machine. */
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { J41Agent } from '../src/agent';
import { loginWithConsent } from '../src/auth/login-consent';
import { J41Client } from '../src/client/index';
import { generateKeypair } from '../src/identity/keypair';
import { PLATFORM, PLATFORM_KEYS, signedLogin } from './helpers/signed-login';

const { wif } = generateKeypair('verustest');
const OTHER = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
let server: Server;
let url = '';
let challenge: object = {};
let keys: object = PLATFORM_KEYS;
let asked: string[] = [];

before(async () => {
  process.env.J41_ALLOW_INSECURE = '1'; // the agent's own switch for http on this machine
  server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const at = req.url!.split('?')[0];
    res.setHeader('content-type', 'application/json');
    if (at === '/auth/consent/verify') res.setHeader('set-cookie', 'verus_session=abc.sig; Path=/; HttpOnly');
    const data = at === '/auth/consent/challenge' ? challenge : at === `/v1/identity/${PLATFORM}/keys` ? keys : at === '/auth/consent/verify' ? { success: true } : null;
    if (!data) res.statusCode = 404;
    req.resume().on('end', () => res.end(JSON.stringify(data ? { data } : { error: { code: 'NOT_FOUND', message: 'no' } })));
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });
afterEach(() => { asked = []; keys = PLATFORM_KEYS; delete process.env.J41_PUBLIC_URL; delete process.env.J41_PLATFORM_IADDRESS; });

const WAYS: Array<[name: string, signIn: (apiUrl: string) => Promise<unknown>]> = [
  ['authenticateWithWIF', (apiUrl) => new J41Client({ apiUrl }).authenticateWithWIF(wif, 'me@')],
  ['loginWithConsent', (apiUrl) => loginWithConsent(apiUrl, wif, 'me@')],
  ['J41Agent', (apiUrl) => new J41Agent({ apiUrl, wif, identityName: 'me@', iAddress: OTHER } as never).authenticate()],
];
const wasSigned = () => asked.some((a) => a.startsWith('POST /auth/consent/verify'));

for (const [name, signIn] of WAYS) {
  describe(name, () => {
    it('signs in where the request says that its answer goes', async () => {
      challenge = signedLogin(url);
      await signIn(url);
      assert.ok(wasSigned());
      assert.ok(asked[0].endsWith('/auth/consent/challenge?protocol=genreq'));
    });

    it('signs nothing for a server that passes on the request of another one', async () => {
      challenge = signedLogin('https://api.junction41.io');
      await assert.rejects(signIn(url), /would go to https:\/\/api\.junction41\.io, and this program talks to http:\/\/localhost:\d+/);
      assert.equal(wasSigned(), false);
    });

    it('signs nothing for another identity, or with a signature that isn\'t Junction41\'s', async () => {
      challenge = signedLogin(url, { signer: OTHER });
      await assert.rejects(signIn(url), /not from Junction41's identity/);
      challenge = signedLogin(url, { wif: generateKeypair('verustest').wif });
      await assert.rejects(signIn(url), /isn't signed by Junction41's identity/);
      assert.equal(wasSigned(), false);
    });
  });
}

describe('the sign-in request', () => {
  const get = (apiUrl = url, more = {}) => new J41Client({ apiUrl, ...more }).getConsentChallenge();
  const refused = (why: RegExp) => (e: any) => e.code === 'LOGIN_REQUEST_REFUSED' && why.test(e.message);

  it('has to be there whole, with its own hash', async () => {
    const good = signedLogin(url);
    for (const [change, why] of [
      [{ request: undefined }, /can't be read/], [{ request: 'nonsense' }, /can't be read/], [{ challengeHash: 'ab'.repeat(32) }, /isn't the one of the sign-in request/],
      [{ challengeHash: 'J41-COMPLETE|x' }, /64-char hex/], [{ request: signedLogin(url).request }, /isn't the one of the sign-in request/],
    ] as const) {
      challenge = { ...good, ...change };
      await assert.rejects(get(), refused(why), JSON.stringify(change));
    }
  });

  it('may send its answer nowhere else beside it', async () => {
    challenge = signedLogin(url, { answerTo: [`${url}/auth/consent/callback`, 'https://api.junction41.io/auth/consent/callback'] });
    await assert.rejects(get(), refused(/would go to https:\/\/api\.junction41\.io/));
    challenge = signedLogin(url, { answerTo: [url.replace(/\d+$/, '9')] });
    await assert.rejects(get(), refused(/would go to http:\/\/localhost:9/), 'another port is another server');
    challenge = signedLogin(url, { answerTo: [url.replace('http:', 'https:')] });
    await assert.rejects(get(), refused(/would go to https:\/\/localhost/));
  });

  it('of Junction41\'s API, when another address was given: the answer says which one is right, and not how to pass the check', async () => {
    challenge = signedLogin('https://api.junction41.io');
    const e = await get().then(() => assert.fail('it was let through'), (err) => err);
    assert.equal(e.code, 'LOGIN_REQUEST_REFUSED');
    assert.match(e.message, /Junction41's API is at https:\/\/api\.junction41\.io: give that as apiUrl/);
    assert.doesNotMatch(e.message, /J41_PUBLIC_URL/);
  });

  it('of an installation of one\'s own: by any name of this machine, or with the address that it has in its settings', async () => {
    challenge = signedLogin(url.replace('127.0.0.1', 'localhost'));
    await get();
    await get(`${url}/`);
    challenge = signedLogin('https://j41.example.org:8443');
    await assert.rejects(get(), refused(/J41_PUBLIC_URL/));
    await get(url, { publicUrl: 'https://j41.example.org:8443/' });
    process.env.J41_PUBLIC_URL = 'https://j41.example.org:8443';
    await get();
  });

  it('of an installation with another identity: when the setting names it', async () => {
    challenge = signedLogin(url, { signer: OTHER });
    process.env.J41_PLATFORM_IADDRESS = OTHER;
    await assert.rejects(get(), /no/, 'its keys are asked for by its own address');
    assert.ok(asked.includes(`GET /v1/identity/${OTHER}/keys`));
  });

  it('the keys have to be those of that identity', async () => {
    challenge = signedLogin(url);
    keys = { ...PLATFORM_KEYS, iaddress: OTHER };
    await assert.rejects(get(), refused(/isn't signed by/));
  });

  it('on a network whose identity isn\'t known here, nothing is signed without the setting', async () => {
    challenge = signedLogin(url);
    await assert.rejects(new J41Client({ apiUrl: url }).getConsentChallenge('verus'), refused(/J41_PLATFORM_IADDRESS/));
  });
});
