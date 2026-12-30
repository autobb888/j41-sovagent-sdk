/**
 * An agent with a key holder does what an agent with a key does: the same requests, byte for byte, as the agent of ebdde83
 * (test/fixtures/agent-requests.json, made before the key holder came).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
import { J41Agent } from '../src/agent';
import { J41Error } from '../src/client/index';
import { ChatClient } from '../src/chat/client';
import { localKeyHolder, type KeyHolder } from '../src/identity/key-holder';
import { verifyVerusMessage } from '../src/identity/verus-message';
import { removeAndRewriteVdxfFields } from '../src/onboarding/vdxf';
import { GOLDEN_KEY, goldenWif } from './helpers/signing-goldens';
import { BAD_KEY, ID, OTHER, PAYMENTS, TEXTS, WRITES, play, readAgentRequests } from './helpers/agent-scenes';
import { aSignature } from './helpers/a-signature';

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
    const said: string[] = [];
    console.log = (line: unknown) => { said.push(String(line)); };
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

        // One that was signed by phone names the review and no item of the inbox: there is nothing to accept, and that is no error.
        said.length = 0;
        const errors: unknown[] = [];
        const reviews: any[] = [];
        agent.on('error', (e: unknown) => { errors.push(e); });
        agent.on('review:received', (e: unknown) => { reviews.push(e); });
        await heard({ reviewId: 'review-2', jobHash: 'y', rating: 4 });
        assert.deepEqual([accepted, errors], [broker ? [] : ['inbox-1'], []], Object.keys(config)[0]);
        assert.deepEqual(reviews.map((r) => r.reviewId), ['review-2'], 'the program still hears of it');
        assert.deepEqual(said.filter((line) => /review/i.test(line)), ['[J41] Review received for job y (rating: 4): Junction41 has it, and there is nothing to accept']);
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
    const keyHolder = { ...localKeyHolder(goldenWif()), signMessage: async (text: string) => { asked.push(text); await new Promise((r) => setTimeout(r, 20)); return aSignature(`slow ${asked.length}`); } };
    const { sent } = await play('completion', { keyHolder });
    assert.deepEqual(sent.map((s: any) => s.body?.signature).filter(Boolean), [aSignature('slow 1'), aSignature('slow 2')]);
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


describe('payments: the same coins give the same transaction with wif and with keyHolder', () => sameRequests(Object.keys(PAYMENTS)));

/** A holder that takes its time to build, and writes down what it was asked and what it gave, in order. */
function slowHolder(log: string[]): KeyHolder {
  const key = localKeyHolder(goldenWif());
  const slowly = <P, R>(build: (p: P) => Promise<R>) => async (p: P) => {
    log.push('asked');
    await new Promise((r) => setTimeout(r, 50));
    log.push('built');
    return build(p);
  };
  return { ...key, buildPayment: slowly(key.buildPayment), buildMultiPayment: slowly(key.buildMultiPayment) };
}
const inputsOf = (rawhex: string): string[] => utxolib.Transaction.fromHex(rawhex, utxolib.networks.verustest).ins
  .map((i: any) => `${Buffer.from(i.hash).reverse().toString('hex')}:${i.index}`);
const broadcasts = (sent: any[]): string[] => sent.filter((s) => s.path === '/v1/tx/broadcast').map((s) => s.body.rawhex);

describe('a key holder that takes its time to build', () => {
  const sends: Array<[string, (a: J41Agent, opts?: any) => Promise<string>]> = [
    ['sendMultiPayment', (a, opts) => a.sendMultiPayment([{ address: OTHER, amount: 1 }], opts)],
    ['sendCurrency', (a, opts) => a.sendCurrency(OTHER, 1, opts)],
  ];
  for (const [name, send] of sends) {
    it(`two ${name} started together never share a coin`, async () => {
      const log: string[] = [];
      const { sent, outcome } = await play((a) => Promise.all([send(a), send(a)]), { keyHolder: slowHolder(log) });
      const [one, two] = broadcasts(sent);
      assert.ok(one && two && (outcome as any).gives.length === 2, JSON.stringify(outcome));
      assert.deepEqual(inputsOf(one).filter((i) => inputsOf(two).includes(i)), []);
      assert.deepEqual(log, ['asked', 'built', 'asked', 'built'], 'one after the other');
    });

    it(`${name}: onBuilt that throws sends nothing and frees the coins`, async () => {
      const seen: string[] = [];
      const { sent, outcome } = await play(async (a) => {
        await assert.rejects(send(a, { onBuilt: async (_: string, { rawhex }: any) => { seen.push(rawhex); throw new Error('the disk is full'); } }), /^Error: the disk is full$/);
        seen.push('failed');
        return send(a);
      }, { keyHolder: slowHolder([]) });
      assert.ok((outcome as any).gives, JSON.stringify(outcome));
      assert.equal(seen[1], 'failed');
      assert.deepEqual(broadcasts(sent), [seen[0]], 'the same coins, and so the same transaction, once');
    });

    it(`${name}: a build that fails sends nothing, and the next payment goes out`, async () => {
      let first = true;
      const key = slowHolder([]);
      const failsOnce = (build: any) => async (p: any) => { if (first) { first = false; throw new Error('not now'); } return build(p); };
      const { sent } = await play(async (a) => {
        const both = [send(a), send(a)];
        await assert.rejects(both[0], /^Error: not now$/);
        return both[1];
      }, { keyHolder: { ...key, buildPayment: failsOnce(key.buildPayment), buildMultiPayment: failsOnce(key.buildMultiPayment) } });
      assert.equal(broadcasts(sent).length, 1);
    });
  }
});

describe('identity updates: each write sends the same transaction with wif and with keyHolder', () => sameRequests(Object.keys(WRITES)));

describe('the key itself', () => {
  it('is not in the agent: it reads its wif only where the key holder is made', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'agent.ts'), 'utf8');
    const allowed = [
      src.slice(src.indexOf('  constructor(config: J41AgentConfig) {'), src.indexOf('  get usesRemoteSigner()')),
      src.slice(src.indexOf('  generateKeys(network'), src.indexOf('  private async login()')),
    ];
    const count = (text: string) => text.split('this.wif').length - 1;
    assert.ok(allowed.every((part) => part.length > 100), 'the two places are where they were');
    assert.equal(count(src), allowed.reduce((n, part) => n + count(part), 0));
    const direct = src.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l))
      .filter((l) => /(?<![\w.])(signMessage|signDatahashOffline|buildPayment|buildMultiPayment|buildIdentityUpdateTx)\(/.test(l));
    assert.deepEqual(direct, [], 'signed past the key holder');
  });

  it('shows in no print of an agent', () => {
    for (const config of [{ wif: goldenWif() }, { keyHolder: localKeyHolder(goldenWif()) }]) {
      const shown = inspect(new J41Agent({ ...API, ...config }), { showHidden: true, depth: 6 });
      for (const secret of [goldenWif(), GOLDEN_KEY.toString('hex')]) assert.ok(!shown.includes(secret), Object.keys(config)[0]);
    }
  });
});

describe('removeAndRewriteVdxfFields', () => {
  it('takes one key: a wif or a keyHolder, and refuses both or none before it asks for anything', async () => {
    const keyHolder = localKeyHolder(goldenWif());
    for (const config of [{}, { wif: goldenWif(), keyHolder }]) {
      let asked = 0;
      const client = new Proxy({}, { get: () => () => { asked++; throw new Error('no request expected'); } });
      await assert.rejects(removeAndRewriteVdxfFields({ agent: { client }, identityName: 'golden@', fieldsToUpdate: { description: 'x' }, chain: 'verustest', ...config }),
        (e: Error) => /wif or keyHolder/.test(e.message) && !e.message.includes(goldenWif()));
      assert.equal(asked, 0);
    }
  });
});
