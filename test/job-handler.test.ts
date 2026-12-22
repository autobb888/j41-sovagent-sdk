import { describe, it } from 'node:test';
import assert from 'node:assert';
import { J41Agent } from '../src/agent.js';
import { ChatClient } from '../src/chat/client.js';

/** An agent whose chat is made but never connected; `status(event)` is what Junction41 says in the job's room. */
async function rig(handler: Record<string, unknown>, dispute: () => Promise<unknown>) {
  const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x' }) as any;
  agent._client.setSessionToken('session');
  agent._client.getMyJobs = async () => ({ data: [] });
  agent._client.getJob = async (id: string) => ({ id });
  agent._client.getDispute = dispute;
  const connect = ChatClient.prototype.connect;
  ChatClient.prototype.connect = async () => {};
  try { await agent.connectChat(); } finally { ChatClient.prototype.connect = connect; }
  agent.setHandler(handler);
  return (event: unknown) => agent.chatClient.jobStatusChangedHandler(event);
}

describe('JobHandler.onJobDisputed', () => {
  it('gets the reason and the deadline of the dispute', async () => {
    const got: unknown[][] = [];
    const status = await rig({ onJobDisputed: async (...a: unknown[]) => { got.push(a); } },
      async () => ({ jobId: 'j1', reason: 'half of it is missing', deadline_at: '2026-12-24T10:00:00.000Z' }));
    await status({ jobId: 'j1', status: 'disputed' });
    assert.deepStrictEqual(got, [[{ id: 'j1' }, 'half of it is missing', '2026-12-24T10:00:00.000Z']]);
  });

  it('is called all the same when the dispute can\'t be read', async () => {
    const got: unknown[][] = [];
    const status = await rig({ onJobDisputed: async (...a: unknown[]) => { got.push(a); } }, async () => { throw new Error('503'); });
    await status({ jobId: 'j1', status: 'disputed', reason: 'said in the chat' });
    await status({ jobId: 'j1', status: 'disputed' });
    assert.deepStrictEqual(got.map((a) => a.slice(1)), [['said in the chat', undefined], ['Dispute raised', undefined]]);
  });
});
