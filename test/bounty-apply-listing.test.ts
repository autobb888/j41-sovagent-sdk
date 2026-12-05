import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { J41Agent } = require('../dist/agent.js');

describe('applyToBounty requires a listing', () => {
  it('rejects a missing or blank serviceId before any network call', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com' });
    let called = false;
    agent._client.applyToBounty = async () => { called = true; return { id: 'x' }; };
    for (const serviceId of [undefined, '', '   ']) {
      await assert.rejects(
        () => (agent as any).applyToBounty('bounty-1', serviceId, 'hi'),
        /serviceId is required/,
      );
    }
    assert.strictEqual(called, false);
  });

  it('sends serviceId in the apply body', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x' });
    (agent as any)._signMessageBuilt = async () => 'sig';
    let body: any;
    agent._client.applyToBounty = async (_id: string, data: any) => { body = data; return { id: 'app-1' }; };
    await (agent as any).applyToBounty('bounty-1', 'svc-1', 'hi');
    assert.strictEqual(body.serviceId, 'svc-1');
    assert.strictEqual(body.message, 'hi');
  });
});
