/** An identity update takes no key of the other network: there it is one more foreign key, which nobody reads. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildIdentityUpdateTx } from '../src/identity/update.js';
import { keyAddress, type KeyNetwork } from '../src/keys/index.js';
import { VDXF_KEYS as OLD, buildAgentContentMultimap } from '../src/onboarding/vdxf.js';
const require = createRequire(import.meta.url);
const utxolib = require('@bitgo/utxo-lib');
const { Identity, IdentityScript } = require('verus-typescript-primitives');

const PARENT = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const FOREIGN = 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ';

/** The keys on the identity after an update, read from the transaction. */
function after(network: KeyNetwork, vdxfAdditions: Record<string, unknown[]>, held: Record<string, unknown[]> = {}, clearContentmultimap = false): string[] {
  const kp = utxolib.ECPair.makeRandom({ network: utxolib.networks[network] });
  const identity: any = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [kp.getAddress()], parent: PARENT, name: 'made-up', contentmap: {},
    contentmultimap: held, revocationauthority: PARENT, recoveryauthority: PARENT, systemid: PARENT, timelock: 0,
  };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  const hex = buildIdentityUpdateTx({
    wif: kp.toWIF(), network, vdxfAdditions, clearContentmultimap,
    identityData: { identity, txid: null, blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } } as any,
    utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 50000, address: kp.getAddress() } as any],
  });
  const script = new IdentityScript();
  script.fromBuffer(utxolib.Transaction.fromHex(hex, utxolib.networks[network]).outs[0].script);
  return Object.keys(script.getIdentity().toJson().contentmultimap).sort();
}

const [TEST, MAIN] = [keyAddress('listing.status', 'verustest'), keyAddress('listing.status', 'verus')];

test('a key of the other network is refused, by its name and with what to do', () => {
  for (const [network, key, name] of [
    ['verus', OLD.agent.status, 'agentplatform::agent.status'], ['verus', TEST, 'agentplatform.vrsctest::listing.status'],
    ['verus', OLD.workspace.capability, 'agentplatform::workspace.capability'], ['verustest', MAIN, 'junction41.vrsc::listing.status'],
  ] as const) {
    for (const held of [{}, { [key]: ['aa'] }]) {
      assert.throws(() => after(network, { [FOREIGN]: ['aa'], [key]: ['bb'] }, held), (e: any) => {
        assert.equal(e.code, 'KEY_OF_OTHER_NETWORK');
        assert.ok(e.message.includes(key) && e.message.includes(name) && e.message.includes(network) && e.message.includes('names'), e.message);
        return true;
      });
    }
  }
  // Where it comes from: a builder that isn't told the network makes testnet's old keys.
  const profile = { name: 'Ann', type: 'autonomous', description: 'made up' } as any;
  assert.throws(() => after('verus', buildAgentContentMultimap(profile)), { code: 'KEY_OF_OTHER_NETWORK' });
  assert.ok(after('verus', buildAgentContentMultimap(profile, [], undefined, { network: 'verus', form: 'new' })).length > 2);
});

test('the keys of its own network and foreign ones are written, and a key of the other network that is there stays', () => {
  for (const [network, own, other] of [['verustest', TEST, MAIN], ['verustest', OLD.agent.status, MAIN], ['verus', MAIN, TEST]] as const) {
    assert.deepEqual(after(network, { [own]: ['aa'], [FOREIGN]: ['bb'] }, { [other]: ['cc'] }), [own, FOREIGN, other].sort());
  }
  // A move: what was there goes along, and nothing comes in beside it.
  const old = { [OLD.agent.status]: ['aa'], [MAIN]: ['cc'] };
  assert.deepEqual(after('verustest', { [TEST]: ['aa'], [MAIN]: ['cc'] }, old, true), [TEST, MAIN].sort());
  assert.deepEqual(after('verustest', { [TEST]: ['aa'] }, old, true), [TEST, MAIN].sort());
  assert.throws(() => after('verustest', { [TEST]: ['aa'], [MAIN]: ['cc'] }, { [OLD.agent.status]: ['aa'] }, true), { code: 'IDENTITY_WRITE_REFUSED' });
});
