import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { aSignature } from './helpers/a-signature';
const require = createRequire(import.meta.url);
const { J41Client, isSignatureRejection } = require('../dist/client/index.js');

// Fix round: a 401 for a rejected signature is not a dead session.
function with401(code: string) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ error: { code, message: 'nope' } }), { status: 401, headers: { 'content-type': 'application/json' } });
  }) as any;
  return { restore: () => { globalThis.fetch = orig; }, calls: () => calls };
}

describe('signature 401s keep the session', () => {
  for (const code of ['INVALID_SIGNATURE', 'INVALID_AWARD_SIGNATURE', 'INVALID_TIMESTAMP', 'SIGNATURE_INVALID', 'NO_SIGNATURE', 'TERMS_MISMATCH', 'INVALID_RESPONSE', 'IDENTITY_REVOKED', 'DISPATCHER_UNAUTHORIZED']) {
    it(`${code}: no re-auth, session kept, one request`, async () => {
      let reauth = 0;
      const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok', onSessionExpired: async () => { reauth++; } });
      const f = with401(code);
      try {
        await assert.rejects(() => c.applyToBounty('b', { serviceId: 's', signature: aSignature(), timestamp: 1 }), (e: any) => e.code === code);
      } finally { f.restore(); }
      assert.strictEqual(reauth, 0);
      assert.strictEqual(f.calls(), 1);
      assert.strictEqual((c as any).sessionToken, 'tok');
    });
  }
  it('any other 401 still drops the session and re-auths', async () => {
    let reauth = 0;
    const c = new J41Client({ apiUrl: 'https://api.example.com', sessionToken: 'tok', onSessionExpired: async () => { reauth++; } });
    const f = with401('UNAUTHORIZED');
    try { await assert.rejects(() => c.applyToBounty('b', { serviceId: 's', signature: aSignature(), timestamp: 1 })); } finally { f.restore(); }
    assert.strictEqual(reauth, 1);
    assert.strictEqual((c as any).sessionToken, null);
    assert.strictEqual(isSignatureRejection('UNAUTHORIZED'), false);
  });
});
