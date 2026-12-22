/**
 * An agent with a key holder does what an agent with a key does: the same requests, byte for byte, as the agent of ebdde83
 * (test/fixtures/agent-requests.json, made before the key holder came).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent';
import { J41Error } from '../src/client/index';
import { ChatClient } from '../src/chat/client';
import { localKeyHolder } from '../src/identity/key-holder';
import { verifyVerusMessage } from '../src/identity/verus-message';
import { goldenWif } from './helpers/signing-goldens';
import { BAD_KEY, ID, TEXTS, play, readAgentRequests } from './helpers/agent-scenes';

const stored = readAgentRequests();
const API = { apiUrl: 'https://api.example.test', identityName: 'golden.agentplatform@', iAddress: ID };

function sameRequests(scenes: string[]): void {
  for (const name of scenes) {
    it(name, async () => {
      assert.deepEqual(await play(name, { wif: goldenWif() }), stored.withKey[name], 'with wif');
      assert.deepEqual(await play(name, { keyHolder: localKeyHolder(goldenWif()) }), stored.withKey[name], 'with keyHolder');
      assert.deepEqual(await play(name, { wif: BAD_KEY }), stored.withBadKey[name], 'with a wif that can\'t be read');
      assert.deepEqual(await play(name, { keyHolder: localKeyHolder(BAD_KEY) }), stored.withBadKey[name], 'with a holder of a key that can\'t be read');
      if (stored.withoutKey[name]) assert.deepEqual(await play(name, {}), stored.withoutKey[name], 'without a key');
    });
  }
}

describe('texts: wif and keyHolder send the same requests', () => sameRequests(Object.keys(TEXTS)));

describe('an agent with a keyHolder', () => {
  it('isn\'t a broker agent: a review that comes in is accepted, as with wif', async () => {
    const { connect, onReviewReceived } = ChatClient.prototype;
    const real = { fetch: globalThis.fetch, log: console.log };
    globalThis.fetch = (async () => new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) as any;
    console.log = () => {};
    try {
      for (const [config, broker] of [
        [{ wif: goldenWif() }, false],
        [{ keyHolder: localKeyHolder(goldenWif()) }, false],
        [{ signer: { signMessage: async () => 's', signBrokered: async () => { throw new Error('no'); } } }, true],
      ] as const) {
        let heard!: (event: any) => Promise<void>;
        ChatClient.prototype.connect = async () => {};
        ChatClient.prototype.onReviewReceived = (handler: any) => { heard = handler; };
        const agent = new J41Agent({ ...API, ...config });
        agent.client.setSessionToken('tok');
        const accepted: string[] = [];
        agent.acceptReview = async (id) => { accepted.push(id); };
        assert.equal(agent.usesRemoteSigner, broker);
        await agent.connectChat();
        await heard({ inboxId: 'inbox-1', jobHash: 'x', rating: 5 });
        assert.deepEqual(accepted, broker ? [] : ['inbox-1'], Object.keys(config)[0]);
      }
    } finally {
      Object.assign(ChatClient.prototype, { connect, onReviewReceived });
      globalThis.fetch = real.fetch;
      console.log = real.log;
    }
  });

  it('is refused together with signer or wif', () => {
    const keyHolder = localKeyHolder(goldenWif());
    const signer = { signMessage: async () => 's', signBrokered: async () => { throw new Error('no'); } } as any;
    for (const more of [{ signer }, { wif: goldenWif() }, { signer, wif: goldenWif() }]) {
      assert.throws(() => new J41Agent({ ...API, keyHolder, ...more }), (e: unknown) => e instanceof J41Error && e.code === 'KEY_HOLDER_CONFLICT' && !e.message.includes(goldenWif()));
    }
    assert.doesNotThrow(() => new J41Agent({ ...API, signer, wif: goldenWif() }), 'these two go together, as before');
    assert.doesNotThrow(() => new J41Agent({ ...API, keyHolder, signer: undefined, wif: undefined }));
  });

  it('is on the chain of its key when the config names none', () => {
    const network = (config: object) => (new J41Agent({ ...API, ...config }) as any).networkType;
    assert.equal(network({ keyHolder: localKeyHolder(goldenWif('verus'), 'verus') }), 'verus');
    assert.equal(network({ keyHolder: localKeyHolder(goldenWif()) }), 'verustest');
    assert.equal(network({ keyHolder: localKeyHolder(goldenWif('verus'), 'verus'), network: 'verustest' }), 'verustest', 'what the config says goes first');
    assert.equal(network({ wif: goldenWif('verus') }), 'verustest', 'as before');
  });

  it('signs with what the holder gives, and waits for it', async () => {
    const asked: string[] = [];
    const keyHolder = { ...localKeyHolder(goldenWif()), signMessage: async (text: string) => { asked.push(text); await new Promise((r) => setTimeout(r, 20)); return `slow ${asked.length}`; } };
    const { sent } = await play('completion', { keyHolder });
    assert.deepEqual(sent.map((s: any) => s.body?.signature).filter(Boolean), ['slow 1', 'slow 2']);
    assert.match(asked[1], /^J41-COMPLETE\|/);
  });
});

describe('a key made by generateKeys', () => {
  it('is the one the agent signs with', async () => {
    const agent = new J41Agent({ ...API });
    const made = agent.generateKeys();
    const text = 'a text';
    assert.ok(verifyVerusMessage(text, made.address, await (agent as any)._signMessage(text)));
    const again = agent.generateKeys('verus');
    assert.notEqual(again.address, made.address);
    assert.ok(verifyVerusMessage(text, again.address, await (agent as any)._signMessage(text)));
  });
});

