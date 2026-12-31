import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildIdentityUpdateTx, identityUpdateFee } from '../src/identity/update.js';
const require = createRequire(import.meta.url);
const utxolib = require('@bitgo/utxo-lib');
const { Identity, IdentityScript } = require('verus-typescript-primitives');

/**
 * verusd 1.3.0 and later take 0.0001 for each 128 bytes of content that begins, and answer "insufficient fee" to less
 * (src/main.cpp, identityFeeFactor). Asked of a verusd 1.3.0-3 without network, 22 December 2026: 128 bytes with 9,999
 * satoshis refused, 129 with 19,999 refused, 1,280 with 99,999 refused and with 100,000 taken, 1,281 with 109,999 refused.
 */
const KEY = 'iK7a5JNJnbeuYWVHCDRpJosj3irGJ5Qa8c'; // vrsc::data.type.string
const parent = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const net = utxolib.networks.verustest;
const kp = utxolib.ECPair.makeRandom({ network: net });
const R = kp.getAddress();
const plain = {
  version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [R], parent, name: 'fee', contentmap: {}, contentmultimap: {},
  revocationauthority: parent, recoveryauthority: parent, systemid: parent, timelock: 0,
};
const sizeOf = (json: object): number => Identity.fromJson(json).toBuffer().length;
/** One value under KEY that makes the content exactly this large. */
function contentOf(bytes: number): Record<string, string[]> {
  for (let n = 1; n <= bytes; n++) {
    const cmm = { [KEY]: ['ab'.repeat(n)] };
    if (sizeOf({ ...plain, contentmultimap: cmm }) - sizeOf(plain) === bytes) return cmm;
  }
  throw new Error(`no value makes ${bytes} bytes`);
}
const feeOf = (json: object): number => identityUpdateFee(Identity.fromJson(json));

test('the fee of an identity update is what the node asks for its content', () => {
  assert.equal(feeOf(plain), 10_000);
  for (const [bytes, fee] of [[128, 10_000], [129, 20_000], [1280, 100_000], [1281, 110_000], [5600, 440_000]]) {
    assert.equal(feeOf({ ...plain, contentmultimap: contentOf(bytes) }), fee, `${bytes} bytes`);
  }
  const more = { ...plain, primaryaddresses: [R, utxolib.ECPair.makeRandom({ network: net }).getAddress()], contentmap: { [KEY]: '11'.repeat(32) } };
  assert.equal(feeOf({ ...more, contentmultimap: contentOf(129) }), 40_000, 'each further primary address and each entry of the content map costs one more');
});

function build(over: object, held: Record<string, string[]> = {}): { fee: number; coins: number } {
  const identity = { ...plain, contentmultimap: held };
  const scriptHex = IdentityScript.fromIdentity(Identity.fromJson(identity)).toBuffer().toString('hex');
  const coins = [60_000, 90_000, 30_000];
  const hex = buildIdentityUpdateTx({
    wif: kp.toWIF(), network: 'verustest', vdxfAdditions: contentOf(1281),
    identityData: { identity: identity as any, txid: null, blockHeight: 10, prevOutput: { txid: '11'.repeat(32), vout: 0, scriptHex, value: 0 } },
    utxos: coins.map((satoshis, i) => ({ txid: `${i + 2}${i + 2}`.repeat(32), vout: 0, satoshis, address: R }) as any),
    ...over,
  });
  const tx = utxolib.Transaction.fromHex(hex, net);
  const spent = tx.ins.slice(0, -1).map((i: any) => coins[Number(i.hash.toString('hex')[0]) - 2]);
  return { fee: spent.reduce((a: number, b: number) => a + b, 0) - tx.outs.slice(1).reduce((a: number, o: any) => a + o.value, 0), coins: spent.length };
}

test('an update pays it, from as many coins as that takes, and pays another fee when it is told to', () => {
  assert.deepEqual(build({}), { fee: 110_000, coins: 2 });
  assert.deepEqual(build({ fee: 150_000 }), { fee: 150_000, coins: 2 });
  assert.deepEqual(build({ vdxfAdditions: { i5fg33q3vWYhanfEiCbc8k19wxymm1HjqH: ['ab'] } }, contentOf(1281)), { fee: 110_000, coins: 2 }, 'what is there already is paid for again');
});

test('too few coins: the message has the amount', () => {
  const none = { utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 109_999, address: R } as any] };
  assert.throws(() => build(none), /need 110000 satoshis, have 109999/);
  assert.throws(() => build({ utxos: [{ txid: '22'.repeat(32), vout: 0, satoshis: 5, address: parent } as any] }), /takes 0\.0011 VRSC/);
});
