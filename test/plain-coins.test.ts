// One output can hold the chain's coin and another currency at once: the change of a wallet that has sent some of the other one is like that. What is
// built here writes only the coin out, so it spends none of them. The scripts are as a Verus node gave them (getaddressutxos, 1.3.0-3), with the
// addresses of the tests in them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
import { isPlainCoin, coinsLeftAlone } from '../src/tx/coins';
import { buildMultiPayment, buildP2IDScript, buildPayment, selectUtxos } from '../src/tx/payment';
import { buildIdentityUpdateTx } from '../src/identity/update';
import type { Utxo } from '../src/client/index';
import type { J41Agent } from '../src/agent';
import { goldenWif } from './helpers/signing-goldens';
import { ID, OTHER, R, play } from './helpers/agent-scenes';
import { withOutput } from './helpers/spent-output';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wif = goldenWif();
const TOKEN = { id: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', name: 'agentplatform' };
const hash = (address: string): string => utxolib.address.fromBase58Check(address).hash.toString('hex');
/** Both scripts of the node with 10 of that currency: at the address of a key, and at a VerusID. How much of the coin is in it stands beside the script. */
const MIXED = {
  R: `1a040300010114${hash(R)}cc35040309010114${hash(R)}1a0131222c229f754588c9af7e66e355264e94240a2282dbea930075`,
  ID: `1b04030001011504${hash(ID)}cc3604030901011504${hash(ID)}1a0131222c229f754588c9af7e66e355264e94240a2282dbea930075`,
};
const PLAIN = { R: `76a914${hash(R)}88ac`, ID: buildP2IDScript(ID).toString('hex') };
let n = 0;
const at = (address: string, satoshis: number, script: string, more: object = {}): Utxo => ({ txid: (n += 1).toString(16).padStart(64, '0'), vout: 0, address, satoshis, height: 7, script, ...more });
const mixed = (satoshis = 49_990_000) => at(R, satoshis, MIXED.R, { otherCurrencies: [{ ...TOKEN, amount: 10 }] });
const spentBy = (rawhex: string): string[] => utxolib.Transaction.fromHex(rawhex, utxolib.networks.verustest).ins.map((i: any) => Buffer.from(i.hash).reverse().toString('hex'));
const caught = (fn: () => unknown): any => { try { fn(); } catch (e) { return e; } throw new Error('it was built'); };

const BUILDERS: Record<string, (utxos: Utxo[], more?: object) => string> = {
  'one payment': (utxos, more) => buildPayment({ wif, toAddress: OTHER, amount: 0.2, utxos, ...more }),
  'a payment to two': (utxos, more) => buildMultiPayment({ wif, outputs: [{ address: OTHER, amount: 0.15 }, { address: R, amount: 0.05 }], utxos, ...more }),
};
const identityData = () => {
  const { identityData: data } = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'identity-raw.json'), 'utf8'));
  data.identity.primaryaddresses = [R];
  data.identity.contentmultimap = {};
  return withOutput(data);
};
const write = (utxos: Utxo[]) => buildIdentityUpdateTx({ wif, identityData: identityData(), utxos, vdxfAdditions: {} });

describe('what can hold nothing but the coin', () => {
  it('by the script: that of an address, of a public key, of a VerusID', () => {
    for (const script of [PLAIN.R, PLAIN.ID, `21${'02'.padEnd(66, 'ab')}ac`, PLAIN.R.toUpperCase()]) assert.equal(isPlainCoin(at(R, 5, script)), true, script);
    // The change of a wallet that has sent some of the other currency, one with the other currency alone, a VerusID itself, nothing, and a script with something behind it.
    for (const script of [MIXED.R, MIXED.ID, MIXED.R.replace('82dbea9300', '81cce3cd00'), '1b04030001011504', `${PLAIN.R}00`, `00${PLAIN.R}`, `${PLAIN.ID}75`]) assert.equal(isPlainCoin(at(R, 5, script)), false, script);
  });
  it('and by what Junction41 says of it, also beside a plain script; without a script the node refuses what isn\'t plain', () => {
    assert.equal(isPlainCoin(at(R, 5, PLAIN.R, { otherCurrencies: [{ ...TOKEN, amount: 1 }] })), false);
    assert.equal(isPlainCoin(at(R, 5, PLAIN.R, { otherCurrencies: [] })), true);
    const { script, ...bare } = at(R, 5, PLAIN.R);
    for (const none of [{}, { script: '' }, { script: null as unknown as string }]) assert.equal(isPlainCoin({ ...bare, ...none }), true);
  });
});

describe('no payment spends one that holds another currency too', () => {
  for (const [what, build] of Object.entries(BUILDERS)) {
    it(`${what}: the plain ones are taken, also when they are smaller`, () => {
      const [big, one, two] = [mixed(900_000_000), at(R, 15_000_000, PLAIN.R), at(ID, 12_000_000, PLAIN.ID)];
      assert.deepEqual(spentBy(build([big, one, two])).sort(), [one.txid, two.txid].sort());
    });
    it(`${what}: with too few plain ones it says how much lies in the others, and signs nothing`, () => {
      const e = caught(() => build([mixed(), at(ID, 60_000_000, MIXED.ID), at(R, 5_000_000, PLAIN.R)]));
      assert.equal(e.code, 'COINS_HOLD_MORE');
      assert.equal(e.message, 'Insufficient funds: need 20010000 satoshis, have 5000000. Another 109990000 satoshis lie in 2 outputs that hold another currency too (10 agentplatform). '
        + 'A payment would lose that currency, so none takes them, and they are safe where they are. Nothing was signed. A Verus wallet that sends all of the other currency away gets the coin back alone.');
    });
    it(`${what}: told to spend that one, it refuses, and doesn't say that it is spent`, () => {
      const coin = mixed();
      const e = caught(() => build([coin, at(R, 90_000_000, PLAIN.R)], { spendOneOf: [{ txid: coin.txid, vout: 0 }] }));
      assert.equal(e.code, 'COIN_NOT_PLAIN');
      assert.match(e.message, /has to spend 1 output that holds another currency too \(10 agentplatform\), and would lose that currency\. Nothing was signed\./);
    });
  }
  it('selectUtxos, which other programs call themselves', () => {
    const small = at(R, 30_000_000, PLAIN.R);
    assert.deepEqual(selectUtxos([mixed(), small], 0.2), { selected: [small], total: 30_000_000 });
    assert.throws(() => selectUtxos([mixed()], 0.2), { code: 'COINS_HOLD_MORE' });
  });
  it('with none of them the words are as they were', () => {
    const e = caught(() => BUILDERS['one payment']([at(R, 5, PLAIN.R), at(R, 0, MIXED.R)]));
    assert.deepEqual([e.message, e.code], ['Insufficient funds: need 20010000 satoshis, have 5', undefined]);
  });
});

describe('the fee of a write on a VerusID', () => {
  it('comes from a plain one', () => {
    const plain = at(R, 2_000_000, PLAIN.R);
    assert.deepEqual(spentBy(write([mixed(), plain]))[0], plain.txid);
  });
  it('is refused with how much lies in the others', () => {
    for (const [more, begin] of [[[], /^No spendable R-address UTXOs for fee\. Fund /], [[at(R, 5, PLAIN.R)], /^Insufficient funds: need \d+ satoshis, have 5\. /]] as const) {
      const e = caught(() => write([mixed(), ...more]));
      assert.match(e.message, begin);
      assert.match(e.message, /Another 49990000 satoshis lie in 1 output that holds another currency too \(10 agentplatform\)/);
      assert.equal(e.code, 'COINS_HOLD_MORE');
    }
  });
});

describe('an agent', () => {
  const coins = (utxos: Utxo[]) => [{ wif }, { 'GET /v1/tx/utxos': { data: { utxos } } }] as const;
  const went = (played: Awaited<ReturnType<typeof play>>) => played.sent.filter((s) => s.path === '/v1/tx/broadcast').map((s) => (s.body as { rawhex: string }).rawhex);
  const WAYS: Record<string, (a: J41Agent) => Promise<unknown>> = {
    sendCurrency: (a) => a.sendCurrency(OTHER, 0.2), 'sendCurrency from the i-address': (a) => a.sendCurrency(OTHER, 0.2, { sourceAddress: ID }),
    sendMultiPayment: (a) => a.sendMultiPayment([{ address: OTHER, amount: 0.2 }]), 'transferFunds to the key': (a) => a.transferFunds('to-r-address', 0.2),
    'transferFunds to the identity': (a) => a.transferFunds('to-identity', 0.2),
  };
  for (const [what, way] of Object.entries(WAYS)) {
    it(`${what}: sends nothing out of them, and the plain ones go`, async () => {
      const both = [mixed(), at(ID, 60_000_000, MIXED.ID)];
      const no = await play(way, ...coins(both));
      assert.match((no.outcome as { throws: string }).throws, /lie in \d outputs? that (may )?holds? another currency too/);
      assert.deepEqual(went(no), []);
      const plain = [at(R, 80_000_000, PLAIN.R), at(ID, 80_000_000, PLAIN.ID)];
      const [raw] = went(await play(way, ...coins([...both, ...plain])));
      assert.ok(spentBy(raw).every((txid) => plain.some((p) => p.txid === txid)));
    });
  }
  it('change goes back to the i-address when all that a payment can take lies there', async () => {
    const [raw] = went(await play(WAYS.sendCurrency, ...coins([mixed(), at(ID, 80_000_000, PLAIN.ID)])));
    assert.equal(utxolib.Transaction.fromHex(raw, utxolib.networks.verustest).outs[1].script.toString('hex'), PLAIN.ID);
  });
});

it('coinsLeftAlone: how many, how much of the coin, and what else they hold, by currency', () => {
  const only = at(ID, 0, MIXED.ID, { otherCurrencies: [{ ...TOKEN, amount: 0.1 }, { id: 'iLHjEd8FDs5xcexbhJbEHZNaarJwa8yyim', name: 'shop', amount: 9 }] });
  assert.deepEqual(coinsLeftAlone([mixed(), at(R, 60_000_000, MIXED.R), only, at(R, 5, PLAIN.R)]), {
    count: 3, satoshis: 109_990_000, currencies: [{ ...TOKEN, amount: 10.1 }, { id: 'iLHjEd8FDs5xcexbhJbEHZNaarJwa8yyim', name: 'shop', amount: 9 }],
  });
  assert.deepEqual(coinsLeftAlone([at(R, 5, PLAIN.R), at(ID, 0, '1b04030001011504')]), { count: 0, satoshis: 0, currencies: [] }, 'an output with nothing in it, like the VerusID itself, is no money');
  assert.deepEqual(coinsLeftAlone(undefined as never), { count: 0, satoshis: 0, currencies: [] });
  for (const odd of [[null], [{}], 'x', [{ ...TOKEN, amount: '10' }]]) {
    assert.deepEqual(coinsLeftAlone([at(R, 5, PLAIN.R, { otherCurrencies: odd })]), { count: 1, satoshis: 5, currencies: [] }, 'an answer that can\'t be read still keeps it out of a payment');
  }
});
