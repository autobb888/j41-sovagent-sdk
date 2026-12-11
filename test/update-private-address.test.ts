import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildIdentityUpdateTx } from '../src/identity/update.js';
import { makeSubDD, VDXF_KEYS } from '../src/onboarding/vdxf.js';
const require = createRequire(import.meta.url);
const utxolib = require('@bitgo/utxo-lib');
const { Identity, IdentityScript } = require('verus-typescript-primitives');
const { SaplingPaymentAddress } = require('verus-typescript-primitives/dist/pbaas/SaplingPaymentAddress.js');

/**
 * Task 3 review I-1 (2026-12-11): an identity update must carry the identity's private (Sapling z) address. Before
 * this fix the builder's identity JSON had no `privateaddress`, so every update removed it on chain. The test builds
 * with the real builder and a key generated here (never stored), and decodes the identity output of the signed tx.
 */
test('an identity update keeps the private address', () => {
  const net = utxolib.networks.verustest;
  const kp = utxolib.ECPair.makeRandom({ network: net });
  const R = kp.getAddress();
  const zAddr = new SaplingPaymentAddress();
  zAddr.fromBuffer(randomBytes(43)); // a random diversifier + pk_d: a well-formed address, not anyone's
  const z = zAddr.toAddressString();
  const parent = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
  const identity = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent, name: 'zcarry', contentmap: {},
    contentmultimap: { [VDXF_KEYS.agent.displayName]: [makeSubDD(VDXF_KEYS.agent.displayName, 'Z')] },
    revocationauthority: parent, recoveryauthority: parent, systemid: parent, privateaddress: z, timelock: 0,
  };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  const hex = buildIdentityUpdateTx({
    wif: kp.toWIF(),
    identityData: { identity: identity as any, txid: null, blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } },
    utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 50000, address: R } as any],
    vdxfAdditions: { [VDXF_KEYS.agent.status]: [makeSubDD(VDXF_KEYS.agent.status, 'inactive')] },
    network: 'verustest',
  });
  const tx = utxolib.Transaction.fromHex(hex, net);
  const script = new IdentityScript();
  script.fromBuffer(tx.outs[0].script);
  const after = script.getIdentity().toJson();
  assert.equal(after.privateaddress, z);
  assert.ok(after.contentmultimap[VDXF_KEYS.agent.displayName], 'the other key is still there');
});

test('an identity without a private address gets none', () => {
  const net = utxolib.networks.verustest;
  const kp = utxolib.ECPair.makeRandom({ network: net });
  const R = kp.getAddress();
  const parent = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
  const identity = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent, name: 'noz', contentmap: {}, contentmultimap: {},
    revocationauthority: parent, recoveryauthority: parent, systemid: parent, timelock: 0,
  };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  const hex = buildIdentityUpdateTx({
    wif: kp.toWIF(),
    identityData: { identity: identity as any, txid: null, blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } },
    utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 50000, address: R } as any],
    vdxfAdditions: { [VDXF_KEYS.agent.status]: [makeSubDD(VDXF_KEYS.agent.status, 'active')] },
    network: 'verustest',
  });
  const script = new IdentityScript();
  script.fromBuffer(utxolib.Transaction.fromHex(hex, net).outs[0].script);
  assert.equal(script.getIdentity().toJson().privateaddress, undefined);
});

test('an identity update keeps the timelock', () => {
  const net = utxolib.networks.verustest;
  const kp = utxolib.ECPair.makeRandom({ network: net });
  const R = kp.getAddress();
  const parent = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
  const identity = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent, name: 'tlock', contentmap: {}, contentmultimap: {},
    revocationauthority: parent, recoveryauthority: parent, systemid: parent, timelock: 1440,
  };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  const hex = buildIdentityUpdateTx({
    wif: kp.toWIF(),
    identityData: { identity: identity as any, txid: null, blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } },
    utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 50000, address: R } as any],
    vdxfAdditions: { [VDXF_KEYS.agent.status]: [makeSubDD(VDXF_KEYS.agent.status, 'active')] },
    network: 'verustest',
  });
  const script = new IdentityScript();
  script.fromBuffer(utxolib.Transaction.fromHex(hex, net).outs[0].script);
  assert.equal(script.getIdentity().toJson().timelock, 1440);
});
