/**
 * Whoever signs can be away, a node that is starting for example. That says nothing about the items of an inbox batch: the call hands the
 * error on, and no item is blamed for it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { J41Agent, J41Error, isSignerAway, localKeyHolder, type KeyHolder } from '../src/index';
import { generateKeypair } from '../src/identity/keypair';
import { VDXF_KEYS } from '../src/onboarding/vdxf';
import { withOutput } from './helpers/spent-output';

const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'identity-raw.json'), 'utf8'));
const away = Object.assign(new Error('The node doesn\'t answer.'), { code: 'NODE_AWAY', isSignerAway: true });
const items: Record<string, any> = {
  review: { id: 'review', type: 'review', status: 'pending', vdxfData: { [VDXF_KEYS.review.record]: 'deadbeef' } },
  attestation: { id: 'attestation', type: 'attestation', status: 'pending', vdxfData: { [VDXF_KEYS.review.attestation]: 'beef' } },
  bad: { id: 'bad', type: 'review', status: 'pending', vdxfData: { [VDXF_KEYS.review.record]: { __bad: 'x' } } }, // passes every check and can't be built
};

/** An agent whose signer is away for the builds with these numbers (the first is 1), or for all from one on. */
function world(isAway: (build: number) => boolean) {
  const kp = generateKeypair('verustest');
  const real = localKeyHolder(kp.wif, 'verustest');
  const did = { builds: [] as string[][], sent: 0, acked: [] as string[] };
  const keyHolder: KeyHolder = {
    ...real, address: kp.address, publicKey: kp.pubkey,
    buildIdentityUpdate: async (p) => {
      did.builds.push(Object.keys(p.vdxfAdditions ?? {}));
      if (isAway(did.builds.length)) throw away;
      return real.buildIdentityUpdate(p);
    },
  };
  const identityData = structuredClone(FIXTURE.identityData);
  identityData.identity.primaryaddresses = [kp.address];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', keyHolder, iAddress: identityData.identity.identityaddress, identityName: 'batchtest.agentplatform@' });
  Object.assign(agent.client, {
    getInboxItem: async (id: string) => ({ data: items[id] }),
    getIdentityRaw: async () => ({ data: withOutput(identityData) }),
    getUtxos: async () => ({ utxos: [{ txid: 'ab'.repeat(32), vout: 0, address: kp.address, satoshis: 100_000 }] }),
    getChainInfo: async () => ({ blockHeight: 1000 }),
    broadcast: async () => { did.sent++; return { txid: 'cafebabe' }; },
    acceptInboxItem: async (id: string) => { did.acked.push(id); return { data: { success: true, status: 'accepted' } }; },
  });
  const accept = (ids: string[], opts?: any) => agent.acceptInboxBatch(ids.map((id) => ({ id, type: items[id].type })), opts);
  return { did, accept };
}
const isThatError = (e: unknown) => e === away;

test('away at the first build: the call hands that error on and tries nothing more', async () => {
  const { did, accept } = world(() => true);
  await assert.rejects(accept(['review', 'attestation']), isThatError);
  assert.equal(did.builds.length, 1);
  assert.deepEqual([did.sent, did.acked], [0, []]);
});

test('away at the first build, which has something else along: the same', async () => {
  const { did, accept } = world((n) => n === 1);
  await assert.rejects(accept(['review'], { along: () => ({ [VDXF_KEYS.agent.payAddress]: ['aa'] }) }), isThatError);
  assert.equal(did.builds.length, 1);
  assert.equal(did.sent, 0);
});

test('a build fails for a reason of its own, and then the signer is away: nobody is blamed', async () => {
  // 1: both, fails by itself. 2: nothing, to see whether anything can be built. 3 and 4: each alone.
  for (const [when, ids] of [[2, ['bad', 'attestation']], [3, ['attestation', 'bad']], [4, ['bad', 'attestation']]] as const) {
    const { did, accept } = world((n) => n === when);
    await assert.rejects(accept([...ids]), isThatError, `away at build ${when}`);
    assert.equal(did.builds.length, when);
    assert.deepEqual([did.sent, did.acked], [0, []]);
  }
});

test('away only when what is left is built: the bad one was found and is named, the good one waits', async () => {
  const { did, accept } = world((n) => n === 5);
  const res = await accept(['bad', 'attestation']);
  assert.deepEqual(res.rejected.map((r) => r.id), ['bad']);
  assert.deepEqual(res.deferred.map((d) => d.id), ['attestation']);
  assert.deepEqual([did.builds.length, did.sent, did.acked], [5, 0, []]);
});

test('the signer is there: the bad one is found, the good one is written', async () => {
  const { did, accept } = world(() => false);
  const res = await accept(['bad', 'attestation']);
  assert.deepEqual(res.rejected.map((r) => r.id), ['bad']);
  assert.deepEqual([res.acked, did.sent], [['attestation'], 1]);
});

test('isSignerAway: only an error that says so itself', () => {
  assert.equal(isSignerAway(away), true);
  assert.equal(isSignerAway(Object.assign(new J41Error('later', 'NODE_AWAY', 503), { isSignerAway: true })), true);
  for (const e of [new Error('The node is away'), new J41Error('no', 'NODE_AWAY', 503), { isSignerAway: 'yes' }, { isSignerAway: false }, 'isSignerAway', null, undefined, 1]) assert.equal(isSignerAway(e), false);
});
