// A VerusID that buys has its money at its i-address, where its owner gets it back. So a payment to several addresses can be told to take
// its coins there and to leave the change there, as sendCurrency can. Told nothing, it leaves the change there if all its coins lie there.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
import type { J41Agent } from '../src/agent';
import { buildP2IDScript } from '../src/tx/payment';
import { goldenWif } from './helpers/signing-goldens';
import { ID, OTHER, R, play } from './helpers/agent-scenes';

const STRANGER = 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3';
const AT_ID = '03'.repeat(32); // the only coin of the scenes that lies at the i-address: 1.2
const AT_R = ['01'.repeat(32), '02'.repeat(32)]; // 1.5 and 0.9
const agent = { wif: goldenWif() };

const script = (address: string): string => (address.startsWith('i') ? buildP2IDScript(address) : utxolib.address.toOutputScript(address, utxolib.networks.verustest)).toString('hex');
const atId = buildP2IDScript(ID).toString('hex');
const pay = (amount: number, opts?: object) => (a: J41Agent) => a.sendMultiPayment([{ address: OTHER, amount }, { address: STRANGER, amount: 0.05 }], opts);
/** What went out: of each payment the coins that it takes, and its outputs as [script, satoshis]. */
const sentOut = (played: Awaited<ReturnType<typeof play>>) => played.sent.filter((s) => s.path === '/v1/tx/broadcast').map((s) => {
  const tx = utxolib.Transaction.fromHex((s.body as { rawhex: string }).rawhex, utxolib.networks.verustest);
  return {
    id: tx.getId() as string,
    from: tx.ins.map((i: any) => Buffer.from(i.hash).reverse().toString('hex')) as string[],
    to: tx.outs.map((o: any) => [o.script.toString('hex'), o.value]) as Array<[string, number]>,
  };
});
const refused = (played: Awaited<ReturnType<typeof play>>, words: RegExp) => {
  assert.match((played.outcome as { throws: string }).throws, words);
  assert.deepEqual(sentOut(played), [], 'nothing went out');
};

describe('sendMultiPayment from the i-address', () => {
  it('takes only the coins there, and the change goes back there', async () => {
    for (const opts of [{ sourceAddress: ID }, { sourceAddress: ID, changeAddress: ID }]) {
      const [only, ...more] = sentOut(await play(pay(0.5, opts), agent));
      assert.deepEqual(more, []);
      assert.deepEqual(only.from, [AT_ID]);
      assert.deepEqual(only.to.slice(0, 2), [[script(OTHER), 50_000_000], [script(STRANGER), 5_000_000]]);
      assert.deepEqual(only.to.slice(2).map(([to]) => to), [atId], 'one change, at the i-address');
      assert.ok(only.to[2][1] > 64_000_000 && only.to[2][1] < 65_000_000);
    }
  });

  it('a second payment takes the change of the first before a block has it, and its change is there again', async () => {
    const twice = async (a: J41Agent) => [await pay(0.5, { sourceAddress: ID })(a), await pay(0.3, { sourceAddress: ID })(a)];
    const [first, second] = sentOut(await play(twice, agent));
    assert.deepEqual(second.from, [first.id]);
    assert.deepEqual(second.to.slice(2).map(([to]) => to), [atId]);
  });

  it('never takes a coin from elsewhere when those there are too few, or none', async () => {
    refused(await play(pay(1.5, { sourceAddress: ID }), agent), /nsufficient/);
    refused(await play(pay(0.5, { sourceAddress: STRANGER }), agent), new RegExp(`No spendable UTXOs on ${STRANGER}`));
  });

  it('leaves the change with nobody else', async () => {
    refused(await play(pay(0.5, { changeAddress: STRANGER }), agent), /Refusing to send change to a non-self address/);
    refused(await play(pay(0.5, { sourceAddress: ID, changeAddress: OTHER }), agent), /Refusing to send change to a non-self address/);
  });

  it('from the key\'s own address the change stays at that address', async () => {
    const [only] = sentOut(await play(pay(0.5, { sourceAddress: R }), agent));
    assert.ok(only.from.every((txid) => AT_R.includes(txid)));
    assert.deepEqual(only.to.slice(2).map(([to]) => to), [script(R)]);
  });

  it('without either, the change goes back to the i-address when every coin lies there, as sendCurrency does it', async () => {
    const onlyAtId = (send: (a: J41Agent) => Promise<unknown>) => async (a: J41Agent) => {
      const { utxos } = await a.client.getUtxos() as any;
      a.client.getUtxos = async () => ({ utxos: utxos.filter((u: any) => u.address === ID) }) as any;
      return send(a);
    };
    for (const send of [pay(0.5), (a: J41Agent) => a.sendCurrency(OTHER, 0.5)]) {
      const [only] = sentOut(await play(onlyAtId(send), agent));
      assert.deepEqual(only.from, [AT_ID]);
      assert.deepEqual(only.to.slice(-1).map(([to]) => to), [atId]);
    }
  });

  it('without either, and with coins at both addresses, the change goes to the key\'s own address as ever', async () => {
    const [only] = sentOut(await play(pay(0.5), agent));
    assert.deepEqual(only.to.slice(2).map(([to]) => to), [script(R)]);
  });

  it('a payment that takes the place of another one also takes its coin from there, or isn\'t made', async () => {
    const [again] = sentOut(await play(pay(0.5, { sourceAddress: ID, spendOneOf: [{ txid: AT_ID, vout: 0 }] }), agent));
    assert.deepEqual(again.from, [AT_ID]);
    refused(await play(pay(0.5, { sourceAddress: ID, spendOneOf: [{ txid: AT_R[0], vout: 0 }] }), agent), /None of the coins/);
  });
});
