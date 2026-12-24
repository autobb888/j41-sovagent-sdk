import { describe, it } from 'node:test';
import assert from 'node:assert';
import { J41Agent } from '../src/agent.js';
import { ChatClient } from '../src/chat/client.js';
import { generateKeypair } from '../src/identity/keypair.js';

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

describe('the end of a session', () => {
  /** What the agent posts when the other side asks for the end. */
  async function atTheEnd(jobConfig: object | undefined, handler: Record<string, unknown> | null) {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: generateKeypair('verustest').wif, iAddress: 'iSeller', jobConfig }) as any;
    const delivered: unknown[][] = [], ended: unknown[] = [];
    agent._client.setSessionToken('session');
    agent._client.getMyJobs = async () => ({ data: [] });
    agent._client.getJob = async (id: string) => ({ id, status: 'in_progress', jobHash: 'cd'.repeat(32) });
    agent._client.deliverJob = async (...a: unknown[]) => { delivered.push(a); };
    agent.on('session:ending', (e: unknown) => ended.push(e));
    const connect = ChatClient.prototype.connect;
    ChatClient.prototype.connect = async () => {};
    try { await agent.connectChat(); } finally { ChatClient.prototype.connect = connect; }
    if (handler) agent.setHandler(handler);
    await agent.chatClient.sessionEndingHandler({ jobId: 'j1', requestedBy: 'iBuyer', reason: 'done', timestamp: '' });
    assert.strictEqual(ended.length, 1);
    return delivered;
  }

  it('delivers nothing by itself, without a handler and with one that says nothing about it', async () => {
    assert.deepStrictEqual(await atTheEnd(undefined, null), []);
    assert.deepStrictEqual(await atTheEnd({ pollInterval: 30_000 }, { onJobRequested: async () => 'hold' }), []);
  });

  it('delivers by itself when it was told to, for a hire that is only a conversation', async () => {
    const [sent] = await atTheEnd({ deliverAtSessionEnd: true }, null);
    assert.strictEqual(sent[0], 'j1');
    assert.match(String(sent[4]), /Session ended/);
  });

  it('leaves it to the handler, also then', async () => {
    const asked: unknown[] = [];
    assert.deepStrictEqual(await atTheEnd({ deliverAtSessionEnd: true }, { onSessionEnding: async (job: any) => { asked.push(job.id); } }), []);
    assert.deepStrictEqual(asked, ['j1']);
  });
});
