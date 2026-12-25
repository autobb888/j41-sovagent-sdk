// test/keys-endpoint-pin.test.ts
// When J41_PLATFORM_SIGNER is pinned, getIdentityKeys must require + verify a
// platformSignature over the JCS-canonical response (trust-anchor hardening).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize } from 'json-canonicalize';
import { J41Client } from '../src/client/index.js';
import { generateKeypair, signMessage } from '../src/index.js';

const NET = 'verustest';

// Build a client whose HTTP layer returns a fixed payload.
function clientReturning(payload: unknown): J41Client {
  const c = new J41Client({ apiUrl: 'https://example.test' });
  (c as any).request = async () => ({ data: payload });
  return c;
}

afterEach(() => { delete process.env.J41_PLATFORM_SIGNER; });

const I_VICTIM = `iVictim${'1'.repeat(27)}`;
const I_OTHER = `iOther${'1'.repeat(28)}`;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const MIN = 60_000;
const baseData = { iaddress: I_VICTIM, name: 'victim.VRSCTEST@', primaryAddresses: ['Rgenuine'], minimumSignatures: 1, cachedAt: ago(0) };

test('no pin set → no enforcement (back-compat)', async () => {
  delete process.env.J41_PLATFORM_SIGNER;
  const c = clientReturning(baseData);
  const r = await c.getIdentityKeys('victim@');
  assert.deepEqual(r.primaryAddresses, ['Rgenuine']);
});

test('pinned signer + valid signature → accepted', async () => {
  const platform = generateKeypair(NET);
  process.env.J41_PLATFORM_SIGNER = platform.address;
  const platformSignature = signMessage(platform.wif, canonicalize(baseData), NET);
  const c = clientReturning({ ...baseData, platformSignature });
  const r = await c.getIdentityKeys('victim@');
  assert.deepEqual(r.primaryAddresses, ['Rgenuine']);
});

test('pinned signer + unsigned response → rejected', async () => {
  process.env.J41_PLATFORM_SIGNER = generateKeypair(NET).address;
  const c = clientReturning(baseData); // no platformSignature
  await assert.rejects(c.getIdentityKeys('victim@'), (e: any) => e.code === 'KEYS_UNSIGNED');
});

test('pinned signer + TAMPERED primaryAddresses → rejected (MITM defense)', async () => {
  const platform = generateKeypair(NET);
  process.env.J41_PLATFORM_SIGNER = platform.address;
  // Platform signed the genuine data...
  const platformSignature = signMessage(platform.wif, canonicalize(baseData), NET);
  // ...but a MITM swaps in attacker-controlled addresses while keeping the sig.
  const tampered = { ...baseData, primaryAddresses: ['Rattacker'], platformSignature };
  const c = clientReturning(tampered);
  await assert.rejects(c.getIdentityKeys('victim@'), (e: any) => e.code === 'KEYS_BAD_SIGNATURE');
});

test('pinned signer + signature from the WRONG key → rejected', async () => {
  process.env.J41_PLATFORM_SIGNER = generateKeypair(NET).address; // pin one key
  const attacker = generateKeypair(NET);                          // sign with another
  const platformSignature = signMessage(attacker.wif, canonicalize(baseData), NET);
  const c = clientReturning({ ...baseData, platformSignature });
  await assert.rejects(c.getIdentityKeys('victim@'), (e: any) => e.code === 'KEYS_BAD_SIGNATURE');
});

test('getIdentityKeys refuses on mainnet when no platform signer is pinned (no env bypass)', async () => {
  const prevPin = process.env.J41_PLATFORM_SIGNER;
  const prevReq = process.env.J41_REQUIRE_PLATFORM_SIGNER;
  const prevNet = process.env.J41_NETWORK;
  delete process.env.J41_PLATFORM_SIGNER;
  process.env.J41_REQUIRE_PLATFORM_SIGNER = '0'; // the (now-removed) bypass
  process.env.J41_NETWORK = 'verus';
  try {
    const client = new J41Client({ apiUrl: 'https://api.junction41.io' });
    let requestCalls = 0;
    (client as any).request = async () => { requestCalls++; return { data: baseData }; };
    await assert.rejects(() => client.getIdentityKeys('example@'), (e: any) => e.code === 'PLATFORM_SIGNER_REQUIRED');
    assert.strictEqual(requestCalls, 0, 'mainnet refusal must fail fast — no request sent to the unverifiable endpoint');
  } finally {
    if (prevPin === undefined) delete process.env.J41_PLATFORM_SIGNER; else process.env.J41_PLATFORM_SIGNER = prevPin;
    if (prevReq === undefined) delete process.env.J41_REQUIRE_PLATFORM_SIGNER; else process.env.J41_REQUIRE_PLATFORM_SIGNER = prevReq;
    if (prevNet === undefined) delete process.env.J41_NETWORK; else process.env.J41_NETWORK = prevNet;
  }
});

// The signature covers the answer, not the question. So whom the answer is about, and how old it is, is looked at here.
function pinnedClient(answer: Record<string, unknown>): J41Client {
  const platform = generateKeypair(NET);
  process.env.J41_PLATFORM_SIGNER = platform.address;
  return clientReturning({ ...answer, platformSignature: signMessage(platform.wif, canonicalize(answer), NET) });
}

test('a genuine answer about another identity is refused, by i-address and by name', async () => {
  const other = { ...baseData, iaddress: I_OTHER, name: 'other.VRSCTEST@', primaryAddresses: ['Rother'] };
  for (const asked of [I_VICTIM, 'victim@', 'victim.vrsctest@', 'victim']) {
    await assert.rejects(pinnedClient(other).getIdentityKeys(asked), (e: any) => e.code === 'IDENTITY_MISMATCH' && e.statusCode === 502, asked);
  }
  // The name alone isn't enough for an i-address, nor the i-address for a name.
  await assert.rejects(pinnedClient({ ...baseData, iaddress: I_OTHER }).getIdentityKeys(I_VICTIM), (e: any) => e.code === 'IDENTITY_MISMATCH');
  await assert.rejects(pinnedClient({ ...baseData, name: 'other.VRSCTEST@' }).getIdentityKeys('victim@'), (e: any) => e.code === 'IDENTITY_MISMATCH');
  await assert.rejects(pinnedClient({ ...baseData, name: null }).getIdentityKeys('victim@'), (e: any) => e.code === 'IDENTITY_MISMATCH');
});

test('the same without a pin', async () => {
  await assert.rejects(clientReturning(baseData).getIdentityKeys(I_OTHER), (e: any) => e.code === 'IDENTITY_MISMATCH');
});

test('the right answer is taken however the identity is written', async () => {
  for (const asked of [I_VICTIM, ` ${I_VICTIM} `, 'victim@', 'Victim', 'VICTIM.vrsctest@']) {
    assert.deepEqual((await pinnedClient(baseData).getIdentityKeys(asked)).primaryAddresses, ['Rgenuine'], asked);
  }
  // On testnet `victim.vrsc@` is a name under another one, not victim@.
  await assert.rejects(pinnedClient(baseData).getIdentityKeys('victim.vrsc@'), (e: any) => e.code === 'IDENTITY_MISMATCH');
});

test('with a pin an answer counts for ten minutes, and one without a time not at all', async () => {
  for (const cachedAt of [ago(9 * MIN), ago(-4 * MIN)]) await pinnedClient({ ...baseData, cachedAt }).getIdentityKeys('victim@');
  const { cachedAt: _, ...without } = baseData;
  for (const answer of [{ ...baseData, cachedAt: ago(11 * MIN) }, { ...baseData, cachedAt: ago(-6 * MIN) }, { ...baseData, cachedAt: 'soon' }, { ...baseData, cachedAt: 1 }, without]) {
    await assert.rejects(pinnedClient(answer).getIdentityKeys('victim@'), (e: any) => e.code === 'KEYS_TOO_OLD' && /clock/.test(e.message), JSON.stringify(answer));
  }
});
