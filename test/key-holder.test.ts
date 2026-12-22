/**
 * The key holder signs and builds with a key and never gives it out. What it signs is what today's functions sign
 * (test/fixtures/signing-goldens.json).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { createRequire } from 'node:module';
import { localKeyHolder, type KeyHolder } from '../src/identity/key-holder';
import { keypairFromWIF } from '../src/identity/keypair';
import { GOLDEN_KEY, goldenWif, identityParams, readGoldens } from './helpers/signing-goldens';

const dist = createRequire(__filename);
const goldens = readGoldens();

/** Every stored entry through the holders of `make`, one for each network. */
async function givesTheStoredBytes(make: (network: 'verus' | 'verustest') => KeyHolder): Promise<void> {
  const on = { verus: make('verus'), verustest: make('verustest') };
  for (const t of goldens.texts) {
    if (t.refused === undefined) assert.equal(await on.verustest.signMessage(t.text), t.signature, t.kind);
    else await assert.rejects(on.verustest.signMessage(t.text), { message: t.refused }, t.kind);
  }
  for (const { network, signature, ...b } of goldens.bound) assert.equal(await on[network].signDatahash(b), signature, `bound to ${b.blockHeight} on ${network}`);
  for (const t of goldens.transactions) {
    const { network, ...params } = t.params;
    const k = on[network as 'verus' | 'verustest'];
    const built = await (t.kind.startsWith('multi') ? k.buildMultiPayment(params) : k.buildPayment(params));
    assert.equal(built.rawhex, t.rawhex, t.kind);
    assert.equal(built.expiryHeight, params.expiryHeight ?? null, t.kind);
    assert.ok(built.spentUtxos.length > 0, t.kind);
    if (built.changeUtxo) assert.equal(built.changeUtxo.txid, t.txid, t.kind);
  }
  for (const i of goldens.identities) {
    const { network, ...params } = identityParams(i.params);
    assert.equal(await on[network as 'verus' | 'verustest'].buildIdentityUpdate(params), i.rawhex, i.kind);
  }
}

test('the key holder gives the stored bytes', () => givesTheStoredBytes((network) => localKeyHolder(goldenWif(network), network)));

test('the key holder of the built package gives the stored bytes', () => {
  const { localKeyHolder: built } = dist('../dist/index.js');
  return givesTheStoredBytes((network) => built(goldenWif(network), network));
});

test('it tells what is public, and works it out at the first read only', () => {
  const kp = keypairFromWIF(goldenWif('verus'), 'verus');
  const k = localKeyHolder(goldenWif('verus'), 'verus');
  assert.deepEqual([k.network, k.address, k.publicKey, k.address], ['verus', kp.address, kp.pubkey, kp.address]);
  assert.equal(localKeyHolder(goldenWif()).network, 'verustest', 'as in the functions it stands in front of');
});

test('making one decodes nothing', () => {
  const k = localKeyHolder('not-a-key');
  assert.equal(k.network, 'verustest');
  assert.throws(() => k.address, (e: Error) => !e.message.includes('not-a-key'));
});

test('the key is in no answer', async () => {
  for (const wif of [goldenWif(), 'K-made-up-key-that-cannot-be-read']) {
    const k = localKeyHolder(wif);
    const shown = [inspect(k, { showHidden: true, depth: 5 }), String(k), Object.keys(k).join()];
    if (wif === goldenWif()) shown.push(JSON.stringify(k), JSON.stringify({ ...k }), inspect({ ...k }, { showHidden: true, getters: true, depth: 5 }));
    for (const failing of [k.signDatahash({ signerIAddress: 'x', datahashHex: 'ab'.repeat(32), blockHeight: 1 }), k.buildPayment({ toAddress: 'x', amount: 1, utxos: [] })]) {
      const e = await failing.then(() => assert.fail('it did not fail'), (err) => err as Error);
      shown.push(inspect(e, { showHidden: true, depth: 5 }), e.message);
    }
    for (const text of shown) {
      for (const secret of [wif, GOLDEN_KEY.toString('hex'), GOLDEN_KEY.toString('base64')]) assert.ok(!text.includes(secret), 'the key is shown');
    }
  }
});

test('an error comes as a rejection', async () => {
  const k = localKeyHolder(goldenWif());
  const calls: Array<[() => Promise<unknown>, RegExp]> = [
    [() => k.buildPayment({ toAddress: k.address, amount: 1, utxos: [] }), /^Error: Insufficient funds: need 100010000 satoshis, have 0$/],
    [() => k.buildMultiPayment({ outputs: [], utxos: [] }), /^Error: At least one output required$/],
    [() => k.buildIdentityUpdate({ identityData: {} as any, utxos: [], vdxfAdditions: {} }), /^Error: Identity prevOutput is required/],
    [() => k.signDatahash({ signerIAddress: k.address, datahashHex: 'no', blockHeight: 1 }), /datahash must be 64 lowercase hex/],
    [() => localKeyHolder('not-a-key').signMessage('x'), /Error/],
    [() => (k as any).buildPayment(), /Error/],
  ];
  for (const [call, message] of calls) {
    let promise!: Promise<unknown>;
    assert.doesNotThrow(() => { promise = call(); }, 'it threw at once');
    assert.ok(promise instanceof Promise);
    await assert.rejects(promise, (e: Error) => message.test(String(e)));
  }
});

test('the key and the network are the holder\'s, whatever a caller passes', async () => {
  const pay = goldens.transactions.find((t) => t.kind === 'pay from R')!;
  const built = await localKeyHolder(goldenWif()).buildPayment({ ...pay.params, network: 'verus', wif: 'another', returnDetails: false } as any);
  assert.equal(built.rawhex, pay.rawhex);
  const id = goldens.identities.find((t) => t.kind === 'a status')!;
  assert.equal(await localKeyHolder(goldenWif()).buildIdentityUpdate({ ...id.params, network: 'verus', wif: 'another' } as any), id.rawhex);
});

test('a replaced identity builder is used', async () => {
  const update = dist('../dist/identity/update.js');
  const { localKeyHolder: built } = dist('../dist/identity/key-holder.js');
  const k = built(goldenWif());
  const original = update.buildIdentityUpdateTx;
  const asked: any[] = [];
  update.buildIdentityUpdateTx = (p: any) => { asked.push(p); return 'the guarded one'; };
  try {
    assert.equal(await k.buildIdentityUpdate({ identityData: { a: 1 }, utxos: [], vdxfAdditions: {} }), 'the guarded one');
  } finally {
    update.buildIdentityUpdateTx = original;
  }
  assert.deepEqual([asked.length, asked[0].network, asked[0].identityData], [1, 'verustest', { a: 1 }]);
});

test('a spy on the SDK\'s signMessage sees what a key holder signs', async () => {
  const sign = dist('../dist/identity/verus-sign.js');
  const { localKeyHolder: built } = dist('../dist/identity/key-holder.js');
  const k = built(goldenWif());
  const original = sign.signMessage;
  const seen: string[] = [];
  sign.signMessage = function (wif: string, message: string, ...rest: unknown[]) { seen.push(message); return original.call(this, wif, message, ...rest); };
  try { await k.signMessage('hello'); } finally { sign.signMessage = original; }
  assert.deepEqual(seen, ['hello']);
});
