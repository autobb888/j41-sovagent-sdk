/**
 * An identity update starts from the output that it spends. What Junction41 says beside it is not signed, and an update that
 * would change what nobody asked for never leaves the builder.
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { J41Agent } from '../src/agent.js';
import { clearBackendFeatureCache } from '../src/backend-features.js';
import { assertCarried, identityInOutput } from '../src/identity/carried.js';
import { buildIdentityUpdateTx } from '../src/identity/update.js';
import { assertRemovalAlone, keyAddress } from '../src/keys/index.js';
import {
  MAX_IDENTITY_BYTES, MULTIMAPREMOVE_KEY, VDXF_KEYS as OLD, buildContentMultimapRemove, buildUpdateIdentityCommand, buildUpdateIdentityPayload, makeSubDD, moveToNewKeys, removeAndRewriteVdxfFields,
} from '../src/onboarding/vdxf.js';
const require = createRequire(import.meta.url);
const utxolib = require('@bitgo/utxo-lib');
const { Identity, IdentityScript } = require('verus-typescript-primitives');
const { SaplingPaymentAddress } = require('verus-typescript-primitives/dist/pbaas/SaplingPaymentAddress.js');

const net = utxolib.networks.verustest;
const PARENT = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const STRANGER = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
const FOREIGN = 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ';
const NEW = (name: string) => keyAddress(name, 'verustest');
const at = (key: string, ...values: string[]) => ({ [key]: values.map((value) => makeSubDD(key, value)) });
const zAddress = () => { const z = new SaplingPaymentAddress(); z.fromBuffer(randomBytes(43)); return z.toAddressString(); };
const keyPair = utxolib.ECPair.makeRandom({ network: net });
const [WIF, R] = [keyPair.toWIF(), keyPair.getAddress()];
const other = utxolib.ECPair.makeRandom({ network: net }).getAddress();

const scriptOf = (json: object): string => IdentityScript.fromIdentity(Identity.fromJson(json)).toBuffer().toString('hex');
const plain = (contentmultimap: Record<string, unknown[]> = {}, over: object = {}): any => ({
  version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent: PARENT, name: 'made-up', contentmap: {}, contentmultimap,
  revocationauthority: PARENT, recoveryauthority: PARENT, systemid: PARENT, timelock: 0, ...over,
});
/** What Junction41 answers: `said` as the identity, and the output that holds `onChain`. */
const answer = (onChain: any, said: any = onChain): any => ({
  identity: said, txid: '11'.repeat(32), blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex: scriptOf(onChain), value: 0 },
});
const utxos = [{ txid: '22'.repeat(32), vout: 0, satoshis: 5_000_000, address: R }] as any;
const written = (hex: string): any => identityInOutput(utxolib.Transaction.fromHex(hex, net).outs[0].script.toString('hex')).toJson();
const bytesOf = (json: any): any => identityInOutput(scriptOf(json)).toJson();
const build = (data: any, vdxfAdditions: Record<string, unknown[]> = at(OLD.agent.status, 'inactive'), more: object = {}) =>
  buildIdentityUpdateTx({ wif: WIF, identityData: data, utxos, vdxfAdditions, network: 'verustest', ...more });

beforeEach((t) => {
  clearBackendFeatureCache();
  (t as any).mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ version: '1', commit: 'c', features: ['vdxf.key-names-v2'] })));
});

const INBOX: Record<string, object> = {
  r1: { id: 'r1', status: 'pending', type: 'review', vdxfData: at(OLD.review.record, '{"rating":5}') },
  a1: { id: 'a1', status: 'pending', type: 'attestation', vdxfData: at(OLD.review.attestation, '{"rating":5}') },
  j1: { id: 'j1', status: 'pending', type: 'job_record', vdxfData: at(OLD.job.record, `{"jobHash":"${'ab'.repeat(32)}"}`) },
};
const idOf = (json: any): string => identityInOutput(scriptOf(json)).getIdentityAddress();
function junction41(data: any, iAddress = idOf(plain())) {
  const sent: string[] = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'made-up@', iAddress, wif: WIF });
  const answers: Record<string, unknown> = {
    getIdentityRaw: { data }, getUtxos: { utxos }, getChainInfo: { blockHeight: 1000 }, refreshAgent: {}, acceptInboxItem: { data: {} },
    getIdentityHistory: { data: { history: [] } },
  };
  for (const [name, value] of Object.entries(answers)) (agent.client as any)[name] = async () => value;
  (agent.client as any).getInboxItem = async (id: string) => ({ data: INBOX[id] });
  (agent.client as any).broadcast = async (hex: string) => { sent.push(hex); return { txid: 'cafe' }; };
  agent.login = async () => {};
  return { agent, sent };
}

const CONTENT = { ...at(OLD.agent.status, 'active'), ...at(OLD.agent.description, 'what it does'), [FOREIGN]: ['00ff', 'deadbeef'] };

test('every write of an agent carries the owner that stands on chain, whatever Junction41 says beside it', async () => {
  const onChain = plain(CONTENT, { privateaddress: zAddress(), timelock: 20, contentmap: { ['ab'.repeat(20)]: 'cd'.repeat(32) } });
  const said = {
    ...plain({ [FOREIGN]: ['00ff'], [STRANGER]: ['aa'] }), primaryaddresses: [R, other], minimumsignatures: 2, revocationauthority: STRANGER, recoveryauthority: STRANGER, flags: 2,
  };
  const writes: Array<[string, (agent: J41Agent) => Promise<unknown>]> = [
    [OLD.agent.status, (agent) => agent.setOnChainStatus('inactive')],
    [OLD.review.record, (agent) => agent.acceptReview('r1')],
    [OLD.agent.description, (agent) => removeAndRewriteVdxfFields({ agent, identityName: 'made-up@', fieldsToUpdate: { description: 'new' }, chain: 'verustest', wif: WIF })],
  ];
  for (const [key, write] of writes) {
    const { agent, sent } = junction41(answer(onChain, said));
    await write(agent);
    const [now, was] = [written(sent[0]), bytesOf(onChain)];
    assert.notDeepEqual(now.contentmultimap[key], was.contentmultimap[key], 'what was asked for is written');
    delete now.contentmultimap[key];
    delete was.contentmultimap[key];
    assert.deepEqual(now, was, 'and nothing else');
  }
});

test('new authorities are written as they were asked for, and nothing beside them', async () => {
  const { agent, sent } = junction41(answer(plain(CONTENT), plain({}, { primaryaddresses: [R, other] })));
  await agent.setRevokeRecoverAuthorities(STRANGER, FOREIGN);
  assert.deepEqual(written(sent[0]), { ...bytesOf(plain(CONTENT)), revocationauthority: STRANGER, recoveryauthority: FOREIGN });
});

test('an output of another identity, one that this key has no say in, and one that can not be read are refused', () => {
  const refused = (code: string) => (e: any) => e.name === 'IdentityWriteError' && e.code === code;
  assert.throws(() => build(answer(plain({}, { name: 'another' }), plain())), refused('IDENTITY_WRITE_REFUSED'));
  assert.throws(() => build(answer(plain({}, { parent: STRANGER }), plain())), refused('IDENTITY_WRITE_REFUSED'));
  assert.throws(() => build(answer(plain({}, { primaryaddresses: [other] }), plain())), /signing key is not a primary address/);
  assert.throws(() => build(answer(plain(), plain({}, { primaryaddresses: [other] }))), /signing key is not a primary address/);
  for (const scriptHex of ['', '76a914', scriptOf(plain()).slice(0, -80)]) {
    assert.throws(() => build({ ...answer(plain()), prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } }), refused('IDENTITY_UNREADABLE'));
  }
});

test('one key on two identities: only the one that the agent is gets written, also when Junction41 leaves out the name', async () => {
  const [mine, mineToo] = [plain(CONTENT), plain(CONTENT, { name: 'my-other-one' })];
  const without = (json: any, ...gone: string[]) => Object.fromEntries(Object.entries(json).filter(([key]) => !gone.includes(key)));
  const lies = { 'names the other one': mineToo, 'no name': without(mineToo, 'name'), 'no name and no parent': without(mineToo, 'name', 'parent'), 'names the right one': mine };
  const writes: Array<[string, (agent: J41Agent) => Promise<unknown>]> = [
    ['setOnChainStatus', (agent) => agent.setOnChainStatus('inactive')],
    ['_updateOnChainStatus', (agent) => (agent as any)._updateOnChainStatus('inactive')],
    ['setRevokeRecoverAuthorities', (agent) => agent.setRevokeRecoverAuthorities(STRANGER, FOREIGN)],
    ['acceptReview', (agent) => agent.acceptReview('r1')],
    ['acceptAttestationTuple', (agent) => agent.acceptAttestationTuple('a1')],
    ['acceptJobRecord', (agent) => agent.acceptJobRecord('j1')],
    ['acceptInboxBatch', (agent) => agent.acceptInboxBatch([{ id: 'r1', type: 'review' }])],
    ['removeAndRewriteVdxfFields', (agent) => removeAndRewriteVdxfFields({ agent, identityName: 'made-up@', fieldsToUpdate: { description: 'new' }, chain: 'verustest', wif: WIF })],
  ];
  for (const [name, write] of writes) {
    for (const [lie, said] of Object.entries(lies)) {
      const { agent, sent } = junction41(answer(mineToo, said));
      await write(agent).catch((e) => e);
      assert.deepEqual(sent, [], `${name}, ${lie}`);
    }
    const { agent, sent } = junction41(answer(mine, without(mine, 'name')));
    await write(agent);
    assert.equal(sent.length, 1, `${name}: its own identity`);
    assert.equal(identityInOutput(utxolib.Transaction.fromHex(sent[0], net).outs[0].script.toString('hex')).getIdentityAddress(), idOf(mine));
  }
});

test('the builder says which identity the output is of; without an i-address the name has to be there', () => {
  const refused = (why: RegExp) => (e: any) => e.name === 'IdentityWriteError' && e.code === 'IDENTITY_WRITE_REFUSED' && why.test(e.message);
  const other = plain({}, { name: 'my-other-one' });
  assert.throws(() => build(answer(other), undefined, { iAddress: idOf(plain()) }), refused(new RegExp(`my-other-one \\(${idOf(other)}\\), and not of ${idOf(plain())}`)));
  const { name: _name, ...nameless } = plain();
  assert.throws(() => build(answer(plain(), nameless)), refused(/made-up/));
  assert.doesNotThrow(() => build(answer(plain(), nameless), undefined, { iAddress: idOf(plain()) }));
});

test('the names are those of the identity on chain, and a removal instruction is not written again', () => {
  const removal = { [MULTIMAPREMOVE_KEY]: ['00'] };
  const before = written(build(answer(plain({ ...at(OLD.agent.type, 'autonomous'), ...removal }), plain()), at(NEW('listing.status'), 'inactive')));
  assert.deepEqual(before.contentmultimap, bytesOf(plain({ ...at(OLD.agent.type, 'autonomous'), ...at(OLD.agent.status, 'inactive') })).contentmultimap);
  const moved = written(build(answer(plain(at(NEW('agent.type'), 'autonomous')), plain(at(OLD.agent.type, 'autonomous'))), at(OLD.agent.status, 'inactive')));
  assert.deepEqual(Object.keys(moved.contentmultimap).sort(), [NEW('agent.type'), NEW('listing.status')].sort());
  // One with none of our keys gets them as they were given: the caller asked Junction41 which ones it reads.
  for (const key of [NEW('listing.status'), OLD.agent.status]) {
    assert.deepEqual(Object.keys(written(build(answer(plain({ [FOREIGN]: ['aa'] })), at(key, 'active'))).contentmultimap).sort(), [key, FOREIGN].sort());
  }
});

test('a removal goes alone in its update: no builder puts it beside a value, new or old', () => {
  const REMOVAL = { [MULTIMAPREMOVE_KEY]: [{ [MULTIMAPREMOVE_KEY]: { version: 1, action: 3, entrykey: FOREIGN } }] };
  const alone = (e: any) => e.code === 'REMOVAL_NOT_ALONE' && /later/.test(e.message);
  const value = at(NEW('listing.status'), 'inactive');
  const held = plain({ [FOREIGN]: ['aa'] });
  // This one writes again what the identity holds, so the removal would stand beside that.
  assert.throws(() => build(answer(held), REMOVAL as any), alone);
  assert.throws(() => build(answer(held), REMOVAL as any, { clearContentmultimap: true }), alone);
  assert.throws(() => build(answer(plain()), { ...value, ...REMOVAL } as any), alone);
  const removal = Object.values(REMOVAL)[0];
  for (const content of [{ ...value, ...REMOVAL }, { ...REMOVAL, ...value }]) {
    assert.throws(() => buildUpdateIdentityPayload('made-up.agentplatform@', content as any), alone);
    assert.throws(() => buildUpdateIdentityCommand({ name: 'made-up', contentmultimap: content }), alone);
    assert.throws(() => assertRemovalAlone(content), alone);
  }
  assert.deepEqual(buildUpdateIdentityPayload('made-up.agentplatform@', { [MULTIMAPREMOVE_KEY]: removal } as any).contentmultimap, REMOVAL);
  assert.equal(buildUpdateIdentityCommand(buildContentMultimapRemove('made-up.agentplatform@', [FOREIGN, STRANGER])).at(0), 'verus', 'several removals can go together');
  assert.doesNotThrow(() => assertRemovalAlone(value));
  assert.doesNotThrow(() => assertRemovalAlone({}));
  assert.doesNotThrow(() => buildUpdateIdentityCommand({ name: 'made-up', primaryaddresses: [R] }));
});

test('a move to the new names takes every value along, or is refused', () => {
  const reviews = at(OLD.review.record, '{"r":1}', '{"r":2}');
  const both = { ...at(NEW('record.review'), '{"r":2}', '{"r":3}'), ...at(NEW('listing.payaddress'), 'new one') };
  const onChain = plain({ ...CONTENT, ...reviews, ...both, ...at(OLD.agent.payAddress, 'old one'), [OLD.workspace.capability]: ['ab'] });
  const move = (said: any, more: object = {}) => {
    const { contentmultimap } = moveToNewKeys({ identity: said, network: 'verustest' });
    return written(build(answer(onChain), contentmultimap, { clearContentmultimap: true, ...more }));
  };
  const now = move(onChain);
  assert.deepEqual(now, bytesOf(plain({
    ...at(NEW('listing.status'), 'active'), ...at(NEW('listing.description'), 'what it does'), [FOREIGN]: ['00ff', 'deadbeef'],
    ...at(NEW('record.review'), '{"r":1}', '{"r":2}', '{"r":3}'), ...at(NEW('listing.payaddress'), 'new one'), [OLD.workspace.capability]: ['ab'],
  })));

  const { [FOREIGN]: _gone, ...noForeign } = onChain.contentmultimap;
  assert.deepEqual(move(plain(noForeign)), now, 'a key that is not ours goes along by itself');
  const { [OLD.review.record]: _reviews, ...noReviews } = onChain.contentmultimap;
  assert.throws(() => move(plain(noReviews)), { code: 'IDENTITY_WRITE_REFUSED' });
  assert.throws(() => move(plain({ ...onChain.contentmultimap, ...at(OLD.agent.description, 'something else') })), { code: 'IDENTITY_WRITE_REFUSED' });
  assert.throws(() => move(plain({ ...onChain.contentmultimap, [STRANGER]: ['aa'] })), { code: 'IDENTITY_WRITE_REFUSED' });
  assert.throws(() => move(onChain, { recoveryauthority: STRANGER }), { code: 'IDENTITY_WRITE_REFUSED' });
  assert.throws(() => build(answer(plain(at(NEW('listing.status'), 'active'))), {}, { clearContentmultimap: true }), { code: 'IDENTITY_WRITE_REFUSED' }, 'it never empties an identity');
});

test('what was signed is compared with what was spent, field by field', () => {
  const prev = Identity.fromJson(bytesOf(plain(CONTENT, { privateaddress: zAddress() })));
  const next = (over: object) => Identity.fromJson({ ...prev.toJson(), ...over });
  const content = prev.toJson().contentmultimap;
  const changes: Array<[string, object]> = [
    ['primaryaddresses', { primaryaddresses: [R, other] }], ['minimumsignatures', { minimumsignatures: 2 }], ['flags', { flags: 2 }], ['timelock', { timelock: 5 }],
    ['revocationauthority', { revocationauthority: STRANGER }], ['recoveryauthority', { recoveryauthority: STRANGER }], ['privateaddress', { privateaddress: zAddress() }],
    ['privateaddress', { privateaddress: undefined }], ['contentmap', { contentmap: { ['ab'.repeat(20)]: 'cd'.repeat(32) } }], ['name', { name: 'another' }], ['parent', { parent: STRANGER }],
    ['systemid', { systemid: STRANGER }], [FOREIGN, { contentmultimap: { ...content, [FOREIGN]: ['deadbeef', '00ff'] } }], [STRANGER, { contentmultimap: { ...content, [STRANGER]: ['aa'] } }],
    [MULTIMAPREMOVE_KEY, { contentmultimap: { ...content, [MULTIMAPREMOVE_KEY]: ['00'] } }], [FOREIGN, { contentmultimap: {} }],
  ];
  assert.doesNotThrow(() => assertCarried(prev, next({}), {}));
  for (const [what, over] of changes) {
    assert.throws(() => assertCarried(prev, next(over), { keys: [OLD.agent.status, OLD.agent.description] }), (e: any) => e.code === 'IDENTITY_WRITE_REFUSED' && e.message.includes(what), what);
  }
  assert.throws(() => assertCarried(prev, next({}), { recoveryauthority: STRANGER }), /recoveryauthority/, 'an authority that was asked for has to be there');
});

test('what the builder itself would lose is refused: a second private address', () => {
  const two = Identity.fromJson(plain(CONTENT, { privateaddress: zAddress() }));
  const second = new SaplingPaymentAddress();
  second.fromBuffer(randomBytes(43));
  two.privateAddresses.push(second);
  const data = answer(plain(CONTENT));
  data.prevOutput.scriptHex = IdentityScript.fromIdentity(two).toBuffer().toString('hex');
  assert.throws(() => build(data), (e: any) => e.code === 'IDENTITY_WRITE_REFUSED' && e.message.includes('privateaddress'));
});

test('an identity that a node wrote: its 21 keys go along byte for byte', () => {
  const { scriptHex } = require('./fixtures/identity-raw.json').identityData.prevOutput;
  const was = identityInOutput(scriptHex).toJson() as any;
  assert.equal(Object.keys(was.contentmultimap).length, 21);
  assert.equal(scriptOf(was), scriptHex);
  const now = written(build(answer({ ...was, primaryaddresses: [R] })));
  for (const key of Object.keys(was.contentmultimap)) {
    if (key !== OLD.agent.status) assert.deepEqual(now.contentmultimap[key], was.contentmultimap[key], key);
  }
});

test('the whole identity is measured before anything is signed, and the refusal says the numbers', async () => {
  const sizeOf = (json: object) => Identity.fromJson(json).toBuffer().length;
  const held = { ...at(OLD.agent.status, 'active'), [FOREIGN]: ['ab'.repeat(4000)] };
  const text = (size: number) => at(OLD.agent.description, 'd'.repeat(size));
  const room = MAX_IDENTITY_BYTES - sizeOf(plain({ ...held, ...text(1000) }));
  const data = answer(plain(held));
  // Each value is far below what one may have; together they are what counts.
  assert.equal(bytesOf(plain(held)).name, 'made-up');
  assert.equal(identityInOutput(utxolib.Transaction.fromHex(build(data, text(1000 + room)), net).outs[0].script.toString('hex')).toBuffer().length, MAX_IDENTITY_BYTES);
  assert.throws(() => build(data, text(1001 + room)), (e: any) => e.code === 'IDENTITY_TOO_LARGE'
    && e.message.includes(`${MAX_IDENTITY_BYTES + 1} bytes`) && e.message.includes(`${sizeOf(plain(held))} now`) && e.message.includes(`holds ${MAX_IDENTITY_BYTES}`));
  const { agent, sent } = junction41(data);
  await assert.rejects(removeAndRewriteVdxfFields({ agent, identityName: 'made-up@', fieldsToUpdate: { description: 'd'.repeat(1001 + room) }, chain: 'verustest', wif: WIF }), { code: 'IDENTITY_TOO_LARGE' });
  assert.deepEqual(sent, []);
  // One that is over it already can still get smaller, or say that it is offline.
  const over = answer(plain({ ...at(OLD.agent.status, 'inactive'), [FOREIGN]: ['ab'.repeat(5800)] }));
  assert.ok(build(over, at(OLD.agent.status, 'active')));
  assert.throws(() => build(over, at(OLD.agent.status, 'inactive now')), { code: 'IDENTITY_TOO_LARGE' });
});

test('a new block from which offers count cuts off the offers that stand there: they aren\'t written again', () => {
  const [since, offer, name] = ['listing.since', 'listing.offer', 'listing.displayname'].map(NEW);
  const says = (text: string) => Buffer.from(text).toString('hex');
  const one = says('{"id":"one"}'), two = says('{"id":"two"}');
  const after = (held: Record<string, unknown[]>, adds: Record<string, unknown[]>, content?: object) => written(build({ ...answer(plain(held)), ...(content && { content }) }, adds)).contentmultimap;
  const stood = { [since]: [says('100')], [offer]: [one], [name]: [says('Shop')], [FOREIGN]: ['00ff'] };
  const { [offer]: _one, ...rest } = stood;

  assert.deepEqual(after(stood, { [since]: [says('200')] }), { ...rest, [since]: [says('200')] }, 'after a theft the thief\'s offer would stay for sale');
  assert.deepEqual(after(stood, { [since]: [says('200')], [offer]: [two] })[offer], [two], 'what comes with it counts');
  assert.deepEqual(after({ ...stood, [since]: ['7b7d'] }, { [since]: [says('200')] })[offer], undefined, 'also in the place of one that nobody can read');
  // Whoever left the block out of the newest update hasn't taken it back: Junction41 reads it in the history.
  const { [since]: _since, ...without } = stood;
  const content = { since: 100, block: 150, updates: 2, refused: null, values: [] };
  assert.equal(after(without, { [since]: [says('200')] }, content)[offer], undefined);

  assert.deepEqual(after(without, { [since]: [says('200')] })[offer], [one], 'the first block cuts off nothing');
  assert.deepEqual(after(without, { [since]: [says('100')] }, content)[offer], [one], 'and neither does the same one again');
  assert.deepEqual(after(stood, { [since]: [says('100')], [name]: [says('Store')] })[offer], [one]);
  assert.deepEqual(after(stood, { [name]: [says('Store')] }), { ...stood, [name]: [says('Store')] });
});

test('a key that is given without a value is taken away, and nothing else', () => {
  const [website, name] = ['listing.profile.website', 'listing.displayname'].map(NEW);
  const stood = { [website]: ['aa'], [name]: ['bb'], [FOREIGN]: ['00ff'] };
  assert.deepEqual(written(build(answer(plain(stood)), { [website]: [] })).contentmultimap, { [name]: ['bb'], [FOREIGN]: ['00ff'] });
  assert.deepEqual(written(build(answer(plain(stood)), { [website]: [], [name]: ['cc'] })).contentmultimap, { [name]: ['cc'], [FOREIGN]: ['00ff'] });
});

test('what has to go and is still there is refused as well as what goes and should stay', () => {
  const [offer, name] = ['listing.offer', 'listing.displayname'].map(NEW);
  const was = identityInOutput(scriptOf(plain({ [offer]: ['aa'], [name]: ['bb'] })));
  const now = (cmm: Record<string, unknown[]>) => identityInOutput(scriptOf(plain(cmm)));
  assert.throws(() => assertCarried(was, was, { gone: [offer] }), { code: 'IDENTITY_WRITE_REFUSED', message: new RegExp(offer) });
  assert.throws(() => assertCarried(was, now({ [name]: ['bb'] }), {}), { code: 'IDENTITY_WRITE_REFUSED', message: new RegExp(offer) });
  assertCarried(was, now({ [name]: ['bb'] }), { gone: [offer] });
});
