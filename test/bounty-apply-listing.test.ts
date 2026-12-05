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
    agent._client.getSession = async () => ({ verusId: 'iApplicant', iAddress: 'iApplicant', expiresAt: '' });
    let body: any;
    agent._client.applyToBounty = async (_id: string, data: any) => { body = data; return { id: 'app-1' }; };
    await (agent as any).applyToBounty('bounty-1', 'svc-1', 'hi');
    assert.strictEqual(body.serviceId, 'svc-1');
    assert.strictEqual(body.message, 'hi');
  });
});

const { buildApplyBountyMessage, buildBountyAwardMessage, buildPostBountyMessage } = require('../dist/signing/messages.js');

describe('wave 2: bounty signing messages match the backend golden', () => {
  it('J41-BOUNTY-APPLY golden (same string in backend, dashboard, dispatcher, MCP)', () => {
    assert.strictEqual(
      buildApplyBountyMessage('b-golden', 'svc-golden', 'iGoldenApplicant', 1700000000),
      'J41-BOUNTY-APPLY|Bounty:b-golden|Service:svc-golden|Applicant:iGoldenApplicant|Ts:1700000000|I apply to claim this bounty with this listing.',
    );
  });

  it('J41-BOUNTY-AWARD golden sorts the applicant i-addresses', () => {
    assert.strictEqual(
      buildBountyAwardMessage('b-golden', ['iZed', 'iAlpha'], 1700000000),
      'J41-BOUNTY-AWARD|Bounty:b-golden|Applicants:iAlpha,iZed|Ts:1700000000|I award this bounty to the listed applicants.',
    );
  });

  it('J41-BOUNTY post canonicalizes the amount like the backend', () => {
    assert.strictEqual(
      buildPostBountyMessage('Find bugs', '100', 'VRSCTEST', 1700000000),
      'J41-BOUNTY|Post:Find bugs|Amount:100.0000|Currency:VRSCTEST|Ts:1700000000|I commit to funding this bounty.',
    );
  });

  it('applyToBounty signs the canonical message with the session identity and the listing', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x' });
    let signed = '';
    (agent as any)._signMessageBuilt = async (m: string) => { signed = m; return 'sig'; };
    agent._client.getSession = async () => ({ verusId: 'iApplicant', iAddress: 'iApplicant', expiresAt: '' });
    let body: any;
    agent._client.applyToBounty = async (_id: string, data: any) => { body = data; return { id: 'app-1' }; };
    await (agent as any).applyToBounty('bounty-1', 'svc-1');
    assert.strictEqual(signed, buildApplyBountyMessage('bounty-1', 'svc-1', 'iApplicant', body.timestamp));
  });
});
