import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseListingKind,
  advertisedIdentity,
  leafFromIdentity,
  kindFromIdentityName,
  KIND_PARENTS,
  LISTING_KINDS,
} from '../src/hosting/kinds.js';
import { PARENTS } from '../src/keys/index.js';
import { J41Client } from '../src/client/index.js';
import { goldenWif } from './helpers/signing-goldens';
import { ID, play } from './helpers/agent-scenes';

describe('parseListingKind', () => {
  it('accepts agent, compute, data, model, skill', () => {
    assert.equal(parseListingKind('agent'), 'agent');
    assert.equal(parseListingKind('compute'), 'compute');
    assert.equal(parseListingKind('data'), 'data');
    assert.equal(parseListingKind('model'), 'model');
    assert.equal(parseListingKind('skill'), 'skill');
  });

  it('rejects missing and lookalikes', () => {
    assert.equal(parseListingKind(undefined), null);
    assert.equal(parseListingKind(''), null);
    assert.equal(parseListingKind('sovcompute'), null);
    assert.equal(parseListingKind('AGENT'), null);
  });
});

describe('advertisedIdentity', () => {
  it('qualifies every kind under agentplatform@ while DeFi is off', () => {
    assert.equal(advertisedIdentity('alice', 'agent'), 'alice.agentplatform@');
    assert.equal(advertisedIdentity('gpu1', 'compute'), 'gpu1.agentplatform@');
    assert.equal(advertisedIdentity('corpus', 'data'), 'corpus.agentplatform@');
    assert.equal(advertisedIdentity('kimi', 'model'), 'kimi.agentplatform@');
    assert.equal(advertisedIdentity('weather', 'skill'), 'weather.agentplatform@');
  });

  it('passes through an already-qualified name', () => {
    assert.equal(advertisedIdentity('gpu1.sovcompute@', 'compute'), 'gpu1.sovcompute@');
    assert.equal(advertisedIdentity('gpu1.sovcompute', 'agent'), 'gpu1.sovcompute@');
  });
});

describe('kindFromIdentityName / leafFromIdentity', () => {
  it('reads kind from the parent suffix including the legacy fleet', () => {
    assert.equal(kindFromIdentityName('alice.sovagent@'), 'agent');
    assert.equal(kindFromIdentityName('old.agentplatform@'), 'agent');
    assert.equal(kindFromIdentityName('gpu1.sovcompute@'), 'compute');
    assert.equal(kindFromIdentityName('corpus.sovdata@'), 'data');
    assert.equal(kindFromIdentityName('kimi.sovmodel@'), 'model');
    assert.equal(kindFromIdentityName('weather.sovskill@'), 'skill');
    // The same answer as kindOfParent gives, and not by the letters alone.
    for (const none of ['bob.alice.sovagent@', 'sovagent@', 'alice.sovagent.other@', 'alice.sovagents@', '', null]) assert.equal(kindFromIdentityName(none), null, String(none));
    assert.equal(kindFromIdentityName('Alice.SovData.VRSCTEST@'), 'data');
    assert.equal(kindFromIdentityName('alice.sovdata@', 'verus'), null);
    assert.equal(kindFromIdentityName('old.agentplatform@', 'verus'), 'agent');
    // Each kind has a parent of its own, the ones of src/keys/parents.ts.
    assert.deepEqual(KIND_PARENTS, Object.fromEntries(PARENTS.map((p) => [p.kind, `${p.name}@`])));
  });

  it('strips any known parent to the leaf', () => {
    assert.equal(leafFromIdentity('gpu1.sovcompute@'), 'gpu1');
    assert.equal(leafFromIdentity('alice.agentplatform@'), 'alice');
    assert.equal(leafFromIdentity('alice'), 'alice');
  });
});

describe('J41Client.onboard sends kind', () => {
  it('defaults kind to agent', async () => {
    const client = new J41Client({ apiUrl: 'https://api.example.com' });
    let body: unknown;
    (client as any).request = async (_m: string, _p: string, b: unknown) => {
      body = b;
      return { status: 'challenge', challenge: 'c', token: 't' };
    };
    await client.onboard('alice', 'Raddr', '02aa');
    assert.deepEqual(body, { name: 'alice', address: 'Raddr', pubkey: '02aa', kind: 'agent' });
  });

  it('POSTs compute kind on both onboard steps', async () => {
    const client = new J41Client({ apiUrl: 'https://api.example.com' });
    const bodies: unknown[] = [];
    (client as any).request = async (_m: string, _p: string, b: unknown) => {
      bodies.push(b);
      return { status: 'challenge', challenge: 'c', token: 't', identity: 'gpu1.sovcompute@', kind: 'compute' };
    };
    await client.onboard('gpu1', 'Raddr', '02aa', 'compute');
    await client.onboardWithSignature('gpu1', 'Raddr', '02aa', 'c', 't', 'sig', 'compute');
    assert.equal((bodies[0] as any).kind, 'compute');
    assert.equal((bodies[1] as any).kind, 'compute');
  });
});

describe('LISTING_KINDS', () => {
  it('has the five kinds that Junction41 has', () => {
    assert.deepEqual([...LISTING_KINDS], ['agent', 'compute', 'data', 'model', 'skill']);
  });
});

describe('J41Agent.register', () => {
  const kindsSent = async (opts?: object) => {
    const played = await play((a) => a.register('golden', 'verustest', opts as any), { wif: goldenWif() });
    assert.deepEqual(played.sent.slice(0, 2).map((s) => s.path), ['/v1/onboard', '/v1/onboard']);
    return { sent: played.sent.slice(0, 2).map((s) => (s.body as { kind: string }).kind), gives: (played.outcome as { gives: { kind: string } }).gives };
  };

  it('makes a VerusID that only buys with `general`, which is no kind of listing', async () => {
    const { sent, gives } = await kindsSent({ kind: 'general' });
    assert.deepEqual(sent, ['general', 'general'], 'in both steps');
    assert.deepEqual(gives, { identity: 'golden.agentplatform@', iAddress: ID, kind: 'general' });
    assert.equal(parseListingKind('general'), null);
  });

  it('is for a sovagent when nobody says a kind, or one that isn\'t known', async () => {
    assert.deepEqual((await kindsSent()).sent, ['agent', 'agent']);
    assert.deepEqual((await kindsSent({ kind: 'sovcompute' })).sent, ['agent', 'agent']);
    assert.deepEqual((await kindsSent({ kind: 'data' })).sent, ['data', 'data']);
  });
});
