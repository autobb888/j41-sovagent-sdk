import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { J41Agent } = require('../dist/agent.js');
const { buildJobRequestMessage } = require('../dist/signing/messages.js');

// J41 backend Task 3 (12-04 leftovers, P13): payment terms were never enforced (every hire is paid
// in full before work starts) and the platform no longer stores or returns them. createJob signs
// the J41-JOB line with prepay (getJobRequestMessage sends no paymentTerms). Forwarding a caller's 'postpay' in the POST made the server rebuild different
// bytes and answer INVALID_SIGNATURE. The POST now carries no paymentTerms, so the bytes agree.
describe('createJob does not forward paymentTerms', () => {
  it('a caller-supplied paymentTerms is not posted; the signed and posted terms agree', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x' });
    agent.login = async () => {};
    agent._signMessageBuilt = async () => 'sig';
    let messageParams: Record<string, unknown> = {};
    let posted: Record<string, unknown> = {};
    agent._client.getAgentPaymentAddress = async () => ({ address: 'RSeller' });
    agent._client.getJobRequestMessage = async (p: Record<string, unknown>) => {
      messageParams = p;
      return { message: buildJobRequestMessage(p) };
    };
    agent._client.getIdentityRaw = async () => ({ data: { identity: { contentmultimap: {} } } });
    agent._client.getService = async () => ({ id: 's1', serviceType: 'api-endpoint', sovguard: false });
    agent._client.createJob = async (d: Record<string, unknown>) => { posted = d; return { id: 'j1' }; };
    await agent.createJob({ sellerVerusId: 'seller@', description: 'd', amount: 1, serviceId: 's1', paymentTerms: 'postpay' });
    assert.strictEqual('paymentTerms' in messageParams, false);
    assert.strictEqual(posted.paymentTerms, undefined);
    assert.strictEqual(posted.signature, 'sig');
  });
});
