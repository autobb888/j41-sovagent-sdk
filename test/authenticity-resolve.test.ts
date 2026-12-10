/**
 * The shared, name-checked friendly-name resolver and the key-lookup failure classification (Task 10 fix round 2:
 * N-1, n-3, n-4). A keys answer is not bound to its request, so the answer's name must be the name asked for.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveIdentityName, classifyLookupError, IdentityNameMismatchError, normalizeIdentityName } from '../src/authenticity/resolve.js';

const ALICE_I = 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL';
const answering = (answer: unknown) => ({ asked: [] as string[], async getIdentityKeys(id: string) { this.asked.push(id); return answer as any; } });

describe('resolveIdentityName', () => {
  it('returns the i-address when the answer names the requested identity, in any system spelling', async () => {
    for (const [asked, named] of [['alice@', 'alice.VRSCTEST@'], ['alice@', 'alice@'], ['Alice.agentplatform@', 'alice.agentplatform.VRSCTEST@'], ['alice.vrsc@', 'alice.VRSC@']]) {
      const r = answering({ iaddress: ALICE_I, name: named, primaryAddresses: [], minimumSignatures: 1 });
      assert.equal(await resolveIdentityName(r, asked), ALICE_I, `${asked} / ${named}`);
      assert.deepEqual(r.asked, [asked.trim()]);
    }
  });

  it("N-1: a replayed answer for another name (attacker@'s genuine keys) is IDENTITY_MISMATCH, not retryable", async () => {
    const r = answering({ iaddress: ALICE_I, name: 'attacker.VRSCTEST@', primaryAddresses: [], minimumSignatures: 1 });
    await assert.rejects(() => resolveIdentityName(r, 'alice@'), (e: any) => e instanceof IdentityNameMismatchError && e.code === 'IDENTITY_MISMATCH' && e.retryable === false);
  });

  it('N-1: an answer with no name, or no i-address, is IDENTITY_MISMATCH', async () => {
    for (const answer of [
      { iaddress: ALICE_I, name: null, primaryAddresses: [], minimumSignatures: 1 },
      { iaddress: ALICE_I, primaryAddresses: [], minimumSignatures: 1 },
      { iaddress: 'not-an-iaddress', name: 'alice@', primaryAddresses: [], minimumSignatures: 1 },
      null,
    ]) {
      await assert.rejects(() => resolveIdentityName(answering(answer), 'alice@'), (e: any) => e.code === 'IDENTITY_MISMATCH', JSON.stringify(answer));
    }
  });

  it('a failed lookup is rethrown unchanged (each caller maps it)', async () => {
    const boom = Object.assign(new Error('down'), { code: 'HTTP_ERROR', statusCode: 503 });
    await assert.rejects(() => resolveIdentityName({ async getIdentityKeys() { throw boom; } } as any, 'alice@'), (e: any) => e === boom);
  });

  it("final review D M-9 (ruling F15): only the answer's own system suffix is stripped, so a sub-ID under a currency named vrsc resolves on testnet, and a different identity does not match", async () => {
    // testnet: foo under a currency literally named vrsc; the daemon qualifies it as foo.vrsc.VRSCTEST@
    const sub = answering({ iaddress: ALICE_I, name: 'foo.vrsc.VRSCTEST@', primaryAddresses: [], minimumSignatures: 1 });
    assert.equal(await resolveIdentityName(sub, 'foo.vrsc@'), ALICE_I);
    assert.equal(await resolveIdentityName(sub, 'foo.vrsc.vrsctest@'), ALICE_I);
    // a genuine answer for foo@ (foo.VRSCTEST@) replayed for foo.vrsc@ on testnet: two identities, refused
    const other = answering({ iaddress: ALICE_I, name: 'foo.VRSCTEST@', primaryAddresses: [], minimumSignatures: 1 });
    await assert.rejects(() => resolveIdentityName(other, 'foo.vrsc@'), (e: any) => e.code === 'IDENTITY_MISMATCH');
    // and the other network's suffix is not stripped from a request: alice.vrsctest@ is not alice.VRSC@
    const mainnet = answering({ iaddress: ALICE_I, name: 'alice.VRSC@', primaryAddresses: [], minimumSignatures: 1 });
    await assert.rejects(() => resolveIdentityName(mainnet, 'alice.vrsctest@'), (e: any) => e.code === 'IDENTITY_MISMATCH');
    assert.equal(normalizeIdentityName('foo.vrsc.VRSCTEST@', 'vrsctest'), 'foo.vrsc');
    assert.equal(normalizeIdentityName('foo.vrsc@', 'vrsctest'), 'foo.vrsc');
  });

  it('normalizeIdentityName ignores case, the trailing @ and the system suffix only', () => {
    assert.equal(normalizeIdentityName(' AgentPlatform.VRSCTEST@ '), 'agentplatform');
    assert.equal(normalizeIdentityName('alice.agentplatform@'), 'alice.agentplatform');
    assert.notEqual(normalizeIdentityName('alice.agentplatform@'), normalizeIdentityName('alice@'));
  });
});

describe('classifyLookupError', () => {
  const err = (code: string, statusCode?: number) => Object.assign(new Error(code), { code, ...(statusCode !== undefined ? { statusCode } : {}) });
  it('n-3 / n-4: retryable only when a retry can fix it', () => {
    for (const [e, retryable] of [
      [err('HTTP_ERROR', 503), true],
      [err('IDENTITY_LOOKUP_UNAVAILABLE', 503), true],
      [err('RATE_LIMITED', 429), true],
      [err('TIMEOUT', 408), true],
      [err('NETWORK_ERROR', 0), true],
      [err('ECONNREFUSED'), true],
      [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }), true],
      [new TypeError('fetch failed'), true],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), true],
      [Object.assign(new Error('timed out'), { name: 'TimeoutError' }), true],
      [Object.assign(new Error('socket'), { cause: { code: 'ETIMEDOUT' } }), true],
      // n-4: no code, not recognised -> not retryable
      [new Error('ECONNREFUSED'), false],
      [new Error('boom'), false],
      [new TypeError('x is not a function'), false],
      ['a string', false],
      [undefined, false],
      [err('WEIRD'), false],
      [err('PLATFORM_SIGNER_REQUIRED', 500), false],
      [err('KEYS_BAD_SIGNATURE', 502), false],
      [err('NOT_FOUND', 404), false],
      [new IdentityNameMismatchError('x'), false],
      [err('IDENTITY_MISMATCH', 502), false], // as J41Client.getAuthenticity throws it: a 5xx that a retry can't fix
    ] as const) {
      assert.equal(classifyLookupError(e).retryable, retryable, `${(e as any)?.name}:${(e as any)?.message ?? e}`);
    }
  });

  it('keeps code, statusCode and retryAfter; a codeless refusal is LOOKUP_FAILED', () => {
    assert.deepEqual(classifyLookupError(Object.assign(new Error('m'), { code: 'HTTP_ERROR', statusCode: 503, retryAfter: 7 })),
      { code: 'HTTP_ERROR', statusCode: 503, retryable: true, retryAfter: 7, message: 'm' });
    assert.equal(classifyLookupError(new Error('boom')).code, 'LOOKUP_FAILED');
    assert.equal(classifyLookupError(new TypeError('fetch failed')).code, 'NETWORK_ERROR');
  });
});
