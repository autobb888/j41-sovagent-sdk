// An update of a VerusID and a payment spend whole coins, and what comes back can be spent once a block has it. A new seller has one coin, so the next command found none
// and said "Fund R…" to somebody who had enough. Junction41's list has only what can be spent, and its balance also what is being spent: what is over waits for its block.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IdentityWriteError, buildIdentityUpdateTx, keyAddress, type J41Agent } from '../src/index';
import { localKeyHolder } from '../src/identity/key-holder';
import { goldenWif } from './helpers/signing-goldens';
import { ID, OTHER, R, WRITES, balanceOf, play, type Scene } from './helpers/agent-scenes';
import { withOutput } from './helpers/spent-output';

const wif = goldenWif();
const WAITS = 'COINS_WAIT_FOR_BLOCK';
/** What the node lists of a VerusID itself: an output with nothing in it. */
const NAME_ITSELF = { txid: '0a'.repeat(32), vout: 0, satoshis: 0, address: ID };
const coin = (satoshis: number, address = R) => ({ txid: '0b'.repeat(32), vout: 0, satoshis, address });
const lies = (coins: any[], waiting: number) => ({ 'GET /v1/tx/utxos': { data: { utxos: coins } }, 'GET /v1/me/balance': balanceOf(coins, waiting) });

/** What it says and how it is called, and that nothing went out. */
async function refusal(way: Scene, answers: Record<string, unknown>, config: object = { wif }) {
  const said: any = {};
  const { sent } = await play(async (a, c) => { try { await way(a, c); } catch (e: any) { Object.assign(said, { name: e.name, code: e.code, message: e.message, isWrite: e instanceof IdentityWriteError }); } }, config, answers);
  assert.deepEqual(sent.filter((s) => s.path === '/v1/tx/broadcast'), []);
  assert.ok(said.message, 'it went through');
  return said;
}

const { 'status through deactivate': _tells, 'a batch with a bad one': _bad, ...THROW } = WRITES;
const EACH_WRITE: Record<string, Scene> = { ...THROW, writeContent: (a) => a.writeContent({ [keyAddress('listing.description', 'verustest')]: ['00'] }) };
const PAY: Record<string, Scene> = {
  sendCurrency: (a) => a.sendCurrency(OTHER, 0.2), 'sendCurrency from one address': (a) => a.sendCurrency(OTHER, 0.2, { sourceAddress: ID }),
  sendMultiPayment: (a) => a.sendMultiPayment([{ address: OTHER, amount: 0.2 }]), 'sendMultiPayment from one address': (a) => a.sendMultiPayment([{ address: OTHER, amount: 0.2 }], { sourceAddress: ID }),
  'transferFunds to the identity': (a) => a.transferFunds('to-identity', 0.2), 'transferFunds to the key': (a) => a.transferFunds('to-r-address', 0.2),
};

describe('a write while the coins wait for a block', () => {
  for (const [what, way] of Object.entries(EACH_WRITE)) {
    it(`${what}: says that they wait, and tells nobody to pay`, async () => {
      for (const coins of [[], [NAME_ITSELF]]) {
        assert.deepEqual(await refusal(way, lies(coins, 99_000_000)), {
          name: 'IdentityWriteError', code: WAITS, isWrite: true, message: 'Your coins are waiting for the next block. Try again in a minute or two. Nothing was written.',
        });
      }
    });
    it(`${what}: where there are none it says how much is needed, and that new ones count later`, async () => {
      const { code, message } = await refusal(way, lies([], 0));
      assert.equal(code, undefined);
      assert.match(message, new RegExp(`^No spendable R-address UTXOs for fee\\. Fund ${R} with at least 0\\.000\\d+ VRSC, unless coins were sent there a moment ago: those count once a block has them\\.$`));
    });
  }

  it('where nobody says it, both are said, and nobody is told to pay', async () => {
    const both = new RegExp(`^No spendable R-address UTXOs for fee: the coins of ${R} are waiting for the next block, or there are none\\. This update takes 0\\.000\\d+ VRSC\\. Look at what lies there before you send any\\. Nothing was written\\.$`);
    for (const balance of [{ data: {} }, { data: { balances: [] } }, { data: { balances: [{ currency: 'VRSCTEST', satoshis: 'much' }] } }]) {
      const { code, message } = await refusal(EACH_WRITE.status, { ...lies([], 0), 'GET /v1/me/balance': balance });
      assert.equal(code, undefined);
      assert.match(message, both);
    }
    const { identityData } = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'identity-raw.json'), 'utf8'));
    identityData.identity.primaryaddresses = [R];
    identityData.identity.contentmultimap = {};
    for (const utxos of [[], [coin(5, ID)]]) assert.throws(() => buildIdentityUpdateTx({ wif, identityData: withOutput(identityData), utxos, vdxfAdditions: {} }), { message: both });
  });

  it('with some, but too few, it says how many can be spent now', async () => {
    const { code, message } = await refusal(EACH_WRITE.status, lies([coin(5)], 99_000_000));
    assert.equal(code, WAITS);
    assert.match(message, /^Some of your coins are waiting for the next block, and the others are too few: \d+ satoshis are needed, and 5 can be spent now\. Try again in a minute or two\. Nothing was written\.$/);
    assert.match((await refusal(EACH_WRITE.status, lies([coin(5)], 7))).message, /^Insufficient funds: need \d+ satoshis, have 5$/, 'with those that wait it would be too few as well');
  });

  it('coins that hold another currency too are still named, where nothing waits', async () => {
    const other = { ...coin(49_990_000), otherCurrencies: [{ id: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', name: 'agentplatform', amount: 10 }] };
    const { code, message } = await refusal(EACH_WRITE.status, lies([other], 0));
    assert.equal(code, 'COINS_HOLD_MORE');
    assert.match(message, /^No spendable R-address UTXOs for fee\. Fund [\s\S]*once a block has them\. Another 49990000 satoshis lie in 1 output that holds another currency too/);
    assert.equal((await refusal(EACH_WRITE.status, lies([other], 99_000_000))).code, WAITS);
  });

  it('it holds for a key that somebody else keeps, whose builder has its own words', async () => {
    const holding = (e: Error) => ({ keyHolder: { ...localKeyHolder(wif), address: R, publicKey: localKeyHolder(wif).publicKey, buildIdentityUpdate: async () => { throw e; } } });
    const words = [`No spendable R-address UTXOs for fee. Fund ${R} with at least 0.0002 VRSCTEST.`, 'No spendable coins: at least one UTXO is required to fund the transaction fee', 'Insufficient funds: your Verus node sees no coins.'];
    for (const said of words) {
      assert.equal((await refusal(EACH_WRITE.status, lies([], 99_000_000), holding(new Error(said)))).code, WAITS, said);
      assert.equal((await refusal(EACH_WRITE.status, lies([], 0), holding(new Error(said)))).message, said);
    }
    // One that says itself what it is, and one about something else.
    for (const e of [Object.assign(new Error('No spendable coins, says the signer'), { code: 'OF_THE_SIGNER' }), new Error('The signer is away')]) {
      assert.deepEqual([(await refusal(EACH_WRITE.status, lies([], 99_000_000), holding(e))).message], [e.message]);
    }
  });
});

describe('a payment while the coins wait for a block', () => {
  for (const [what, way] of Object.entries(PAY)) {
    it(`${what}: says that they wait, and that nothing was sent`, async () => {
      const { code, message } = await refusal(way, lies([], 99_000_000));
      assert.deepEqual([code, message], [WAITS, 'Your coins are waiting for the next block. Try again in a minute or two. Nothing was sent.']);
    });
    it(`${what}: with none, it says both`, async () => {
      const { code, message } = await refusal(way, lies([], 0));
      assert.equal(code, undefined);
      assert.match(message, /^No (?:UTXOs available|spendable UTXOs on \S+): none lie there, or they wait for a block\. Nothing was sent\.$/);
    });
  }

  it('with some, but too few', async () => {
    const some = { ...coin(5_000_000), txid: '0c'.repeat(32) };
    const { code, message } = await refusal(PAY.sendCurrency, lies([some], 99_000_000));
    assert.deepEqual([code, message], [WAITS, 'Some of your coins are waiting for the next block, and the others are too few: 20010000 satoshis are needed, and 5000000 can be spent now. Try again in a minute or two. Nothing was sent.']);
    assert.equal((await refusal(PAY.sendCurrency, lies([some], 15_000_000))).message, 'Insufficient funds: need 20010000 satoshis, have 5000000');
    assert.equal((await refusal(PAY.sendCurrency, { ...lies([some], 0), 'GET /v1/me/balance': {} })).message, 'Insufficient funds: need 20010000 satoshis, have 5000000. Coins that wait for a block aren\'t counted.');
  });

  it('the change of its own payment is spent at once, so nothing waits for that', async () => {
    const twice: Scene = async (a: J41Agent) => {
      await a.sendCurrency(OTHER, 0.5);
      a.client.getUtxos = async () => ({ utxos: [] }) as any;
      const e: any = await a.sendCurrency(OTHER, 0.7).catch((x) => x);
      return [e.code ?? null, e.message];
    };
    const { outcome } = await play(twice, { wif }, lies([coin(100_000_000)], 0));
    assert.deepEqual(outcome, { gives: [null, 'Insufficient funds: need 70010000 satoshis, have 49990000'] });
  });
});

it('where there are enough coins, nobody asks for the balance', async () => {
  let asked = 0;
  const counts = (way: Scene): Scene => (a, c) => { a.client.getBalance = async () => { asked += 1; throw new Error('not needed'); }; return way(a, c); };
  for (const way of [...Object.values(EACH_WRITE), ...Object.values(PAY)]) assert.ok('gives' in ((await play(counts(way), { wif })).outcome as object));
  assert.equal(asked, 0);
});
