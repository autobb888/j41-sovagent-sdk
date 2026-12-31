/**
 * A name below one of the five parents: every write of this package gives it the new key names from its first block, as plain bytes, and nothing
 * of what is said by an offer there. The parent says it, so Junction41 isn't asked.
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { accountContent, sellerContent } from '../src/account/index.js';
import { J41Agent } from '../src/agent.js';
import { clearBackendFeatureCache } from '../src/backend-features.js';
import { identityInOutput } from '../src/identity/carried.js';
import { localKeyHolder } from '../src/identity/key-holder.js';
import { buildIdentityUpdateTx } from '../src/identity/update.js';
import { PARENTS, fullKeyName, keyAddress, valueText } from '../src/keys/index.js';
import {
  VDXF_KEYS as OLD, buildAgentContentMultimap, buildCanonicalAgentUpdate, buildContentMultimapRemove, buildJobCompletionAdditions, buildUpdateIdentityCommand, buildUpdateIdentityPayload, decodeContentMultimap, makeSubDD, namesToWrite, removeAndRewriteVdxfFields,
} from '../src/onboarding/vdxf.js';
const require = createRequire(import.meta.url);
const utxolib = require('@bitgo/utxo-lib');
const { Identity, IdentityScript } = require('verus-typescript-primitives');

const net = utxolib.networks.verustest;
const SOVDATA = PARENTS.find((p) => p.kind === 'data')!.verustest;
const AGENTPLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const NEW = (name: string) => keyAddress(name, 'verustest');
const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');
const at = (key: string, value: string) => ({ [key]: [makeSubDD(key, value)] });
const keyPair = utxolib.ECPair.makeRandom({ network: net });
const [WIF, R] = [keyPair.toWIF(), keyPair.getAddress()];

const scriptOf = (json: object): string => IdentityScript.fromIdentity(Identity.fromJson(json)).toBuffer().toString('hex');
const plain = (contentmultimap: Record<string, unknown[]> = {}, parent = SOVDATA): any => ({
  version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent, name: 'made-up', contentmap: {}, contentmultimap,
  revocationauthority: parent, recoveryauthority: parent, systemid: AGENTPLATFORM, timelock: 0,
});
const answer = (json: any): any => ({ identity: json, txid: '11'.repeat(32), blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex: scriptOf(json), value: 0 } });
const utxos = [{ txid: '22'.repeat(32), vout: 0, satoshis: 5_000_000, address: R }] as any;
const written = (tx: string): Record<string, unknown[]> => identityInOutput(utxolib.Transaction.fromHex(tx, net).outs[0].script.toString('hex')).toJson().contentmultimap;

let asked: string[];
beforeEach((t) => {
  asked = [];
  clearBackendFeatureCache();
  // A Junction41 that doesn't say that it reads the new names.
  (t as any).mock.method(globalThis, 'fetch', async (url: string) => { asked.push(url); return new Response(JSON.stringify({ version: '1', commit: 'c', features: [] })); });
});

function agentOn(json: any) {
  const sent: string[] = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'made-up.sovdata@', iAddress: identityInOutput(scriptOf(json)).getIdentityAddress(), wif: WIF });
  const items: Record<string, object> = {
    r1: { id: 'r1', status: 'pending', type: 'review', vdxfData: at(OLD.review.record, '{"rating":5}') },
    a1: { id: 'a1', status: 'pending', type: 'attestation', vdxfData: at(OLD.review.attestation, '{"rating":5}') },
    j1: { id: 'j1', status: 'pending', type: 'job_record', vdxfData: at(OLD.job.record, `{"jobHash":"${'ab'.repeat(32)}"}`) },
  };
  const answers: Record<string, unknown> = { getIdentityRaw: { data: answer(json) }, getUtxos: { utxos }, getChainInfo: { blockHeight: 1000 }, refreshAgent: {}, acceptInboxItem: { data: {} }, getIdentityHistory: { data: { history: [] } } };
  for (const [name, value] of Object.entries(answers)) (agent.client as any)[name] = async () => value;
  (agent.client as any).getInboxItem = async (id: string) => ({ data: items[id] });
  (agent.client as any).broadcast = async (tx: string) => { sent.push(tx); return { txid: 'cafe' }; };
  agent.login = async () => {};
  return { agent, sent };
}

test('an empty name below one of the five: every write has the new key names, and nobody is asked', async () => {
  const writes: Array<[string, (agent: J41Agent) => Promise<unknown>]> = [
    ['listing.status', (agent) => agent.setOnChainStatus('inactive')],
    ['listing.status', (agent) => (agent as any)._updateOnChainStatus('inactive')],
    ['listing.description', (agent) => removeAndRewriteVdxfFields({ agent, identityName: 'made-up.sovdata@', fieldsToUpdate: { description: 'what it does' }, chain: 'verustest', wif: WIF })],
    ['record.review', (agent) => agent.acceptReview('r1')],
    ['record.reviewAttestation', (agent) => agent.acceptAttestationTuple('a1')],
    ['record.job', (agent) => agent.acceptJobRecord('j1')],
    ['record.review', (agent) => agent.acceptInboxBatch([{ id: 'r1', type: 'review' }])],
  ];
  for (const content of [{}, { iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ: ['00ff'] }, at(OLD.agent.status, 'active')]) {
    for (const [name, write] of writes) {
      const { agent, sent } = agentOn(plain(content));
      await write(agent);
      assert.equal(sent.length, 1, name);
      const now = written(sent[0]);
      assert.deepEqual(Object.keys(now).filter((key) => !Object.hasOwn(content, key)), [NEW(name)], name);
      if (name === 'listing.status') assert.deepEqual(now[NEW(name)], [hex('inactive')], 'plain bytes');
      if (name === 'listing.description') assert.deepEqual(now[NEW(name)], [hex('what it does')], 'plain bytes');
    }
  }
  assert.deepEqual(asked, []);
  // The same writes on a name below agentplatform@ go on as before: this Junction41 doesn't say that it reads the new names.
  const { agent, sent } = agentOn(plain({}, AGENTPLATFORM));
  await agent.setOnChainStatus('inactive');
  assert.deepEqual(Object.keys(written(sent[0])), [OLD.agent.status]);
  assert.notDeepEqual(written(sent[0])[OLD.agent.status], [hex('inactive')]);
  assert.equal(asked.length, 1);
});

test('the builder of the transaction goes by the parent in the output, whoever made the content', () => {
  const build = (json: any, vdxfAdditions: Record<string, unknown[]>, more: object = {}) => buildIdentityUpdateTx({ wif: WIF, identityData: answer(json), utxos, vdxfAdditions, network: 'verustest', ...more });
  assert.deepEqual(Object.keys(written(build(plain(), at(OLD.agent.status, 'active')))), [NEW('listing.status')]);
  assert.deepEqual(Object.keys(written(build(plain({}, AGENTPLATFORM), at(OLD.agent.status, 'active')))), [OLD.agent.status]);
  // What an older program would write there, under either name, never leaves the builder.
  const refused = (name: string) => (e: any) => e.name === 'KeyNameError' && e.code === 'NOT_ON_THIS_NAME' && e.message.includes(name) && /Nothing was written/.test(e.message);
  for (const key of [OLD.agent.services, NEW('agent.services')]) assert.throws(() => build(plain(), { ...at(key, '[]'), ...at(NEW('listing.status'), 'active') }), refused('agent.services'));
  assert.throws(() => build(plain(), at(OLD.workspace.capability, '{}')), refused('workspace.capability'));
  assert.throws(() => build(plain(), at(NEW('terms.policy'), '{"kind":"general"}'), { clearContentmultimap: true }), refused('terms.policy'));
  assert.doesNotThrow(() => build(plain({}, AGENTPLATFORM), at(OLD.agent.services, '[]')));
  // What somebody wrote there before stays as it is: an update never takes away what it wasn't asked for.
  const held = at(NEW('agent.type'), 'autonomous');
  assert.deepEqual(Object.keys(written(build(plain(held), at(NEW('listing.status'), 'active')))).sort(), [NEW('agent.type'), NEW('listing.status')].sort());
});

test('writeContent writes what sellerContent and accountContent made, in one transaction, and leaves the rest', async () => {
  const held = { [NEW('listing.offer')]: ['01'], iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ: ['00ff'], [NEW('listing.description')]: [hex('before')] };
  const seller = sellerContent({ parent: SOVDATA, name: 'Weather', description: 'now' }, 'verustest');
  const account = accountContent({ page: { v: 1, tagline: 'Hello' }, sovguard: 'junction41', isSeller: true }, 'verustest');
  const { agent, sent } = agentOn(plain(held));
  assert.deepEqual(await agent.writeContent({ ...seller, ...account }), { txid: 'cafe' });
  assert.equal(sent.length, 1);
  assert.deepEqual(written(sent[0]), { ...held, ...seller, ...account });
  // A buyer below agentplatform@ has a page too.
  const buyer = agentOn(plain({}, AGENTPLATFORM));
  await buyer.agent.writeContent(account);
  assert.deepEqual(written(buyer.sent[0]), account);
  // One that is still on the names of before has to move first: these keys never had such a name.
  const old = agentOn(plain(at(OLD.agent.status, 'active'), AGENTPLATFORM));
  await assert.rejects(old.agent.writeContent(account), { code: 'NO_OLD_NAME' });
  // What the caller has just read isn't asked for again: a second answer could be about something that they never saw.
  const looked = agentOn(plain(held)), { data } = await looked.agent.client.getIdentityRaw();
  looked.agent.client.getIdentityRaw = async () => { throw new Error('asked again'); };
  assert.deepEqual(await looked.agent.writeContent(seller, data), { txid: 'cafe' });
  assert.deepEqual(written(looked.sent[0]), { ...held, ...seller });
  await assert.rejects(agent.writeContent({}), { code: 'NOTHING_TO_CHANGE' });
  await assert.rejects(agent.writeContent(at(NEW('agent.type'), 'tool') as Record<string, string[]>), { code: 'NOT_ON_THIS_NAME' });
  assert.deepEqual([sent.length, old.sent.length], [1, 0]);
});

test('the profile update refuses a field of before: nothing is signed, and nothing is sent', async () => {
  const { agent, sent } = agentOn(plain());
  const signed: unknown[] = [];
  const keyHolder = { ...localKeyHolder(WIF, 'verustest'), network: 'verustest' as const, address: R, publicKey: '02', buildIdentityUpdate: async (p: unknown) => { signed.push(p); return 'aa'; } };
  for (const field of ['services', 'markup', 'listing.category', 'terms.dispute']) {
    await assert.rejects(removeAndRewriteVdxfFields({ agent, identityName: 'made-up.sovdata@', fieldsToUpdate: { [field]: 'x' }, chain: 'verustest', keyHolder }), { code: 'NOT_ON_THIS_NAME' }, field);
  }
  assert.deepEqual([signed, sent], [[], []]);
});

test('namesToWrite takes the parent, by its address or by the whole name', async () => {
  const client = { getBaseUrl: () => 'https://api.example.test' };
  const below = { network: 'verustest', form: 'new', sells: 'data' };
  for (const parent of [SOVDATA, 'ann.sovdata@']) for (const cmm of [null, {}, at(OLD.agent.status, 'active')]) assert.deepEqual(await namesToWrite(cmm, 'verustest', client, parent), below);
  assert.deepEqual(asked, []);
  assert.deepEqual(await namesToWrite({}, 'verustest', client, 'ann.agentplatform@'), { network: 'verustest', form: 'before' });
  // A caller of before, without the parent, is told so: it never gets the names of before for what may stand below one of the five.
  const asks = asked.length;
  for (const none of [undefined, null, '']) for (const cmm of [{}, at(OLD.agent.status, 'active')]) await assert.rejects(namesToWrite(cmm, 'verustest', client, none as never), { code: 'NO_PARENT' });
  assert.equal(asked.length, asks);
});

test('what goes to a node has the new names there as well, and nothing of before', () => {
  const old = at(OLD.agent.services, '[]');
  const refused = { name: 'KeyNameError', code: 'NOT_ON_THIS_NAME' };
  const run = (payload: Record<string, unknown>, chain?: 'verustest' | 'verus') => JSON.parse(buildUpdateIdentityCommand(payload, chain).at(-1)!).contentmultimap;
  for (const content of [old, at(NEW('agent.services'), '[]'), { ...at(NEW('listing.status'), 'active'), ...at(OLD.workspace.capability, '{}') }]) {
    assert.throws(() => buildUpdateIdentityPayload('alice.sovagent@', content), refused);
    assert.throws(() => buildUpdateIdentityPayload('alice.sovagent@', content, 'verustest'), refused);
    // As the payload says the name, and as a node says it.
    for (const said of [{ name: 'alice', parent: 'sovagent' }, { name: 'alice@', parent: 'sovagent@' }, { name: 'alice', parent: SOVDATA }, { name: 'alice.sovagent@' }]) assert.throws(() => run({ ...said, contentmultimap: content }), refused, JSON.stringify(said));
    assert.deepEqual(buildUpdateIdentityPayload('alice.agentplatform@', content).contentmultimap, content);
    assert.deepEqual(run({ name: 'alice', parent: 'agentplatform', contentmultimap: content }), content);
    assert.deepEqual(run({ name: 'alice', parent: AGENTPLATFORM, contentmultimap: content }), content);
  }
  // A key that has a new name gets it, as in a transaction that is built here. Mainnet has no names of before.
  const status = { [OLD.agent.status]: [hex('active')], iForeign: ['00'] };
  assert.deepEqual(buildUpdateIdentityPayload('alice.sovagent@', status).contentmultimap, { [NEW('listing.status')]: [hex('active')], iForeign: ['00'] });
  assert.deepEqual(run({ name: 'alice', parent: 'sovagent', contentmultimap: status }), { [NEW('listing.status')]: [hex('active')], iForeign: ['00'] });
  assert.deepEqual(buildUpdateIdentityPayload('alice.sovagent@', status, 'verus').contentmultimap, status);
  // What isn't ours goes along exactly as it was given, a removal without a list for one.
  const removal = buildContentMultimapRemove('alice.sovagent@', [NEW('listing.offer')]) as { contentmultimap: Record<string, unknown> };
  assert.deepEqual(buildUpdateIdentityPayload('alice.sovagent@', removal.contentmultimap as any).contentmultimap, removal.contentmultimap);
  assert.deepEqual(run(removal), removal.contentmultimap);
  const bare = Object.fromEntries(Object.keys(removal.contentmultimap).map((key) => [key, { version: 1, action: 3, entrykey: NEW('listing.offer') }]));
  assert.deepEqual(run({ ...removal, contentmultimap: bare }), bare);
  // Under both names: where many values stand none is lost, and where only one does it is the one under the new name.
  const both = { [OLD.job.record]: '01', [NEW('record.job')]: '02', [OLD.agent.status]: hex('active'), [NEW('listing.status')]: hex('inactive') };
  assert.deepEqual(run({ name: 'alice', parent: 'sovagent', contentmultimap: both }), { [NEW('record.job')]: ['01', '02'], [NEW('listing.status')]: hex('inactive') });
  assert.deepEqual(run({ name: 'alice', parent: 'sovagent', contentmultimap: { iForeign: '00', [NEW('listing.status')]: hex('active') } }), { iForeign: '00', [NEW('listing.status')]: hex('active') });
  assert.deepEqual(run({ name: 'alice', parent: 'sovagent', contentmultimap: status }, 'verus'), status);
});

test('the builders of content write plain values under the new names there, and refuse what an offer says', async () => {
  const names = { network: 'verustest', form: 'new', sells: 'agent' } as const;
  const update = buildCanonicalAgentUpdate({ fullName: 'ann.sovagent@', primaryaddresses: [R], vdxfKeys: {}, fields: { displayName: 'Ann', description: 'día', profileTags: ['a', 'b'] } });
  assert.deepEqual(update.contentmultimap, { [NEW('listing.displayname')]: [hex('Ann')], [NEW('listing.description')]: [hex('día')], [NEW('listing.profile.tags')]: [hex('["a","b"]')] });
  assert.throws(() => buildCanonicalAgentUpdate({ fullName: 'ann.sovagent@', primaryaddresses: [R], vdxfKeys: {}, fields: { type: 'autonomous' } }), { code: 'NOT_ON_THIS_NAME' });
  assert.throws(() => buildAgentContentMultimap({ name: 'Ann', type: 'autonomous', description: 'x' }, [], undefined, names), { code: 'NOT_ON_THIS_NAME' });
  const receipt = buildJobCompletionAdditions({ jobRecord: { jobHash: 'ab' } as any, names });
  assert.deepEqual(Object.keys(receipt).map((key) => fullKeyName(key, 'verustest')), ['agentplatform.vrsctest::record.job']);
  assert.equal(JSON.parse(valueText(receipt[NEW('record.job')][0])!).jobHash, 'ab');
  // Below agentplatform@ as today.
  const today = buildCanonicalAgentUpdate({ fullName: 'ann.agentplatform@', primaryaddresses: [R], vdxfKeys: {}, fields: { type: 'autonomous' } });
  assert.deepEqual(today.contentmultimap, at(OLD.agent.type, 'autonomous'));
});

test('a profile is read from plain values as well', () => {
  const cmm = { [NEW('listing.displayname')]: [hex('Old'), hex('Ann')], [NEW('listing.description')]: [hex('123')], [NEW('listing.payaddress')]: [hex(R)], [NEW('listing.profile.tags')]: [hex('["a"]')], [NEW('listing.profile.website')]: [hex('https://a.example')] };
  assert.deepEqual(decodeContentMultimap(cmm).profile, { name: 'Ann', description: '123', payAddress: R, profile: { tags: ['a'], website: 'https://a.example' } });
});
