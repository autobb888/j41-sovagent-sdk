/** What an agent writes to its identity: under the names the identity has, whichever names the inbox item came with. */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { clearBackendFeatureCache } from '../src/backend-features.js';
import { localKeyHolder, type KeyHolder } from '../src/identity/key-holder.js';
import { keyAddress, type KeyNetwork } from '../src/keys/index.js';
import { DATA_DESCRIPTOR_KEY, VDXF_KEYS as OLD, makeSubDD, moveToNewKeys, removeAndRewriteVdxfFields } from '../src/onboarding/vdxf.js';
import { goldenWif } from './helpers/signing-goldens.js';

const NEW = (name: string, network: KeyNetwork = 'verustest') => keyAddress(name, network);
const at = (key: string, value: string) => ({ [key]: [makeSubDD(key, value)] });
const hex = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('hex');
const ID = 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg';
const FOREIGN = 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ';

/** What Junction41 says it can do (null: it doesn't answer), and which addresses were asked. */
let features: string[] | null;
let versionAsked: string[];
beforeEach((t) => {
  features = ['vdxf.key-names-v2'];
  versionAsked = [];
  clearBackendFeatureCache();
  (t as any).mock.method(globalThis, 'fetch', async (url: string) => {
    if (!url.endsWith('/v1/version')) return new Response('{}', { headers: { 'content-type': 'application/json' } });
    versionAsked.push(url);
    if (!features) throw new Error('no answer');
    return new Response(JSON.stringify({ version: '1', commit: 'c', features }));
  });
});

/** An agent on an identity with this content. `writes` has what it would put on chain, `asked` what it asked Junction41. */
function agentOn(contentmultimap: Record<string, unknown[]> | undefined, items: Record<string, any> = {}, network: KeyNetwork = 'verustest') {
  const writes: Array<Record<string, unknown[]>> = [];
  const asked: string[] = [];
  const keyHolder: KeyHolder = {
    ...localKeyHolder(goldenWif(network), network), network, address: 'R', publicKey: '02',
    buildIdentityUpdate: async (p) => { writes.push({ ...p.vdxfAdditions }); return 'aa'; },
  };
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network, identityName: 'ann.agentplatform@', iAddress: ID, keyHolder });
  const client = agent.client as any;
  const answers: Record<string, (id: string) => unknown> = {
    getInboxItem: (id) => ({ data: { id, status: 'pending', ...items[id] } }),
    getIdentityRaw: () => ({ data: { identity: { name: 'ann', contentmultimap }, blockHeight: 1, prevOutput: { txid: 'ab', vout: 0, scriptHex: '', value: 0 } } }),
    getUtxos: () => ({ utxos: [{ txid: 'ab'.repeat(32), vout: 0, satoshis: 100000 }] }),
    getChainInfo: () => ({ blockHeight: 1000 }),
    broadcast: () => ({ txid: 'cafe' }),
    acceptInboxItem: () => ({ data: { success: true } }),
  };
  for (const [name, answer] of Object.entries(answers)) client[name] = async (id: string) => { asked.push(name); return answer(id); };
  agent.login = async () => {};
  return { agent, writes, asked, keyHolder };
}

const BEFORE = at(OLD.agent.type, 'autonomous');
const MOVED = at(NEW('agent.type'), 'autonomous');
/** What stands on the identity, its network, and the address that a key then has. */
const IDENTITIES: Array<[string, Record<string, unknown[]> | undefined, KeyNetwork, (old: string, name: string) => string]> = [
  ['on the old names', BEFORE, 'verustest', (old) => old],
  ['moved', MOVED, 'verustest', (_old, name) => NEW(name)],
  ['with both', { ...BEFORE, ...MOVED }, 'verustest', (_old, name) => NEW(name)],
  ['with nothing of ours', { [FOREIGN]: ['ab'] }, 'verustest', (_old, name) => NEW(name)],
  ['with no content', undefined, 'verustest', (_old, name) => NEW(name)],
  ['on mainnet', at(NEW('agent.type', 'verus'), 'autonomous'), 'verus', (_old, name) => NEW(name, 'verus')],
  ['on mainnet, with old keys', BEFORE, 'verus', (_old, name) => NEW(name, 'verus')],
];

for (const [what, content, network, key] of IDENTITIES) {
  test(`an identity ${what}: status, profile fields and inbox items are written under its names`, async () => {
    const statusKey = key(OLD.agent.status, 'listing.status');
    const one = agentOn(content, {}, network);
    await one.agent.setOnChainStatus('inactive');
    await one.agent.deactivate({ removeServices: false }).catch(() => {});
    assert.deepEqual(one.writes, [at(statusKey, 'inactive'), at(statusKey, 'inactive')]);

    const fields = agentOn(content, {}, network);
    await removeAndRewriteVdxfFields({
      agent: fields.agent, identityName: 'ann@', chain: network, keyHolder: fields.keyHolder,
      fieldsToUpdate: { description: 'made up', 'listing.payaddress': ID, 'review.record': 'x' },
    });
    assert.deepEqual(fields.writes, [{
      ...at(key(OLD.agent.description, 'listing.description'), 'made up'), ...at(key(OLD.agent.payAddress, 'listing.payaddress'), ID),
      ...at(key(OLD.review.record, 'record.review'), 'x'),
    }]);

    const [review, attestation] = [hex({ jobHash: 'a' }), hex({ v: 1 })];
    for (const form of network === 'verus' ? ['new'] as const : ['before', 'new'] as const) {
      const items = {
        r: { type: 'review', vdxfData: { [keyAddress('record.review', network, form)]: review } },
        a: { type: 'attestation', vdxfData: { [keyAddress('record.reviewAttestation', network, form)]: attestation } },
        j: { type: 'job_record', jobHash: 'h' },
      };
      const [reviewKey, attestKey, jobKey] = [key(OLD.review.record, 'record.review'), key(OLD.review.attestation, 'record.reviewAttestation'), key(OLD.job.record, 'record.job')];
      const inbox = agentOn(content, items, network);
      await inbox.agent.acceptReview('r');
      await inbox.agent.acceptAttestationTuple('a');
      await inbox.agent.acceptJobRecord('j');
      const [r, a, j] = inbox.writes;
      assert.deepEqual([r, a], [{ [reviewKey]: [review] }, { [attestKey]: [attestation] }]);
      assert.deepEqual(Object.keys(j), [jobKey]);
      assert.equal((j[jobKey][0] as any)[DATA_DESCRIPTOR_KEY].label, jobKey);

      const batch = agentOn(content, items, network);
      const result = await batch.agent.acceptInboxBatch([{ id: 'r', type: 'review' }, { id: 'a', type: 'attestation' }, { id: 'j', type: 'job_record' }]);
      assert.deepEqual([result.rejected, result.deferred, result.acked], [[], [], ['r', 'a', 'j']]);
      assert.equal(batch.writes.length, 1);
      assert.deepEqual(Object.keys(batch.writes[0]), [reviewKey, attestKey, jobKey]);
      assert.deepEqual([batch.writes[0][reviewKey], batch.writes[0][attestKey]], [[review], [attestation]]);
      assert.equal((batch.writes[0][jobKey][0] as any)[DATA_DESCRIPTOR_KEY].label, jobKey);
    }
  });
}

test('an identity with nothing of ours gets the new names only from a Junction41 that says it reads them', async () => {
  const items = {
    r: { type: 'review', vdxfData: { [OLD.review.record]: hex({ jobHash: 'a' }) } },
    a: { type: 'attestation', vdxfData: { [OLD.review.attestation]: hex({ v: 1 }) } },
    j: { type: 'job_record', jobHash: 'h' },
  };
  const everyWrite = async (content: Record<string, unknown[]> | undefined, network: KeyNetwork = 'verustest') => {
    clearBackendFeatureCache();
    const { agent, writes, keyHolder } = agentOn(content, network === 'verus' ? {} : items, network);
    await agent.setOnChainStatus('active');
    await agent.deactivate({ removeServices: false }).catch(() => {});
    await removeAndRewriteVdxfFields({ agent, identityName: 'ann@', chain: network, keyHolder, fieldsToUpdate: { description: 'x' } });
    if (network === 'verustest') {
      await agent.acceptReview('r');
      await agent.acceptAttestationTuple('a');
      await agent.acceptJobRecord('j');
      await agent.acceptInboxBatch([{ id: 'r', type: 'review' }]);
    }
    return writes.map((write) => Object.keys(write).join());
  };
  const [before, now] = (['before', 'new'] as const).map((form) =>
    ['listing.status', 'listing.status', 'listing.description', 'record.review', 'record.reviewAttestation', 'record.job', 'record.review'].map((name) => keyAddress(name, 'verustest', form)));
  for (const says of [['signing.canonical-v1'], [], null]) {
    features = says;
    for (const content of [{ [FOREIGN]: ['ab'] }, {}, undefined]) assert.deepEqual(await everyWrite(content), before, JSON.stringify(says));
  }
  features = ['vdxf.key-names-v2'];
  assert.deepEqual(await everyWrite({ [FOREIGN]: ['ab'] }), now);
  assert.deepEqual([...new Set(versionAsked)], ['https://api.example.test/v1/version']);

  // Nobody is asked where it makes no difference: the identity has names, or it is on mainnet, which has only the new ones.
  versionAsked = [];
  features = null;
  assert.deepEqual([await everyWrite(BEFORE), await everyWrite(MOVED)], [before, now]);
  assert.deepEqual(await everyWrite({}, 'verus'), ['listing.status', 'listing.status', 'listing.description'].map((name) => NEW(name, 'verus')));
  assert.deepEqual(versionAsked, []);
});

test('mainnet: an inbox item with an old key is refused', async (t) => {
  t.mock.method(console, 'error', () => {});
  const items = { r: { type: 'review', vdxfData: { [OLD.review.record]: 'ab' } } };
  const { agent, writes } = agentOn({}, items, 'verus');
  await assert.rejects(agent.acceptReview('r'), /after whitelist/);
  assert.equal((await agent.acceptInboxBatch([{ id: 'r', type: 'review' }])).rejected.length, 1);
  assert.deepEqual(writes, []);
});

test('a batch: two reviews with different names for their key are one key, so the second waits', async () => {
  const items = { a: { type: 'review', vdxfData: { [OLD.review.record]: 'aa' } }, b: { type: 'review', vdxfData: { [NEW('record.review')]: 'bb' } } };
  for (const [content, key] of [[BEFORE, OLD.review.record], [MOVED, NEW('record.review')]] as const) {
    const { agent, writes } = agentOn(content, items);
    const result = await agent.acceptInboxBatch([{ id: 'a', type: 'review' }, { id: 'b', type: 'review' }]);
    assert.deepEqual(writes, [{ [key]: ['aa'] }]);
    assert.deepEqual(result.deferred.map((d) => d.id), ['b']);
  }
});

test('a batch: what already stands on the identity, under either name, needs its answer and no transaction', async () => {
  const items = {
    a: { type: 'attestation', vdxfData: at(OLD.review.attestation, 'ff') },
    r: { type: 'review', vdxfData: { [OLD.review.record]: hex({ jobHash: 'a', rating: 5 }) } },
  };
  const there = { ...at(OLD.review.attestation, 'ff'), [OLD.review.record]: [hex({ jobHash: 'a', rating: 5, other: 'encoding' }), hex({ jobHash: 'b' })] };
  const moved = moveToNewKeys({
    identity: { name: 'ann', identityaddress: ID, parent: ID, primaryaddresses: ['RLYfmiW9oguuzs9fDmQUk6yLc6kGkarSoZ'], minimumsignatures: 1, revocationauthority: ID, recoveryauthority: ID, contentmultimap: there },
    network: 'verustest',
  }).contentmultimap;
  for (const content of [there, moved, { ...MOVED, ...there }]) {
    const { agent, writes } = agentOn(content, items);
    const result = await agent.acceptInboxBatch([{ id: 'a', type: 'attestation' }, { id: 'r', type: 'review' }]);
    assert.deepEqual(writes, []);
    assert.deepEqual(result.acked, ['a', 'r']);
  }
});

test('profile fields: a name that is wrong fails before anything is asked for, a key the old names lack before anything is written', async () => {
  const { agent, writes, asked, keyHolder } = agentOn(BEFORE);
  const write = (fieldsToUpdate: Record<string, string>) => removeAndRewriteVdxfFields({ agent, identityName: 'ann@', chain: 'verustest', keyHolder, fieldsToUpdate });
  await assert.rejects(write({ nope: 'x' }), /Unknown VDXF field/);
  assert.deepEqual(asked, []);
  await assert.rejects(write({ 'listing.kind': 'agent' }), (e: any) => e.code === 'NO_OLD_NAME');
  assert.deepEqual(writes, []);
});

test('profile fields: without a chain it is the one of the key holder', async () => {
  for (const [network, content, key] of [['verustest', BEFORE, OLD.agent.description], ['verus', {}, NEW('listing.description', 'verus')]] as const) {
    const { agent, writes, keyHolder } = agentOn(content, {}, network);
    await removeAndRewriteVdxfFields({ agent, identityName: 'ann@', keyHolder, fieldsToUpdate: { description: 'x' } } as any);
    assert.deepEqual(writes, [at(key, 'x')]);
  }
});

test('a registration on mainnet offers the names of mainnet, one on testnet those of today', async () => {
  for (const [network, key] of [['verustest', OLD.agent.displayName], ['verus', NEW('listing.displayname', 'verus')]] as const) {
    const { agent } = agentOn({}, {}, network);
    (agent.client as any).registerAgent = async () => ({ agentId: 'a-1' });
    let offered: any;
    agent.on('vdxf:payload', (payload: any) => { offered = payload.contentmultimap; });
    await agent.registerWithJ41({ name: 'Ann', type: 'autonomous', description: 'made up', canary: false } as any);
    assert.deepEqual(offered[key], [makeSubDD(key, 'Ann')], network);
  }
});
