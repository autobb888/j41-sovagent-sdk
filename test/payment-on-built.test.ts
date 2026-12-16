// The id of a payment is known before it leaves: `onBuilt` gets it once the transaction is signed and before it goes
// out, so whoever writes it down there can look the payment up after a crash and never pays twice.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { J41Agent } = require('../dist/agent.js');
const { J41Error } = require('../dist/client/index.js');
const { generateKeypair } = require('../dist/identity/keypair.js');
const payment = require('../dist/tx/payment.js');
const utxolib = require('@bitgo/utxo-lib');

const recorded: Array<{ txid: string; hex: string }> = JSON.parse(
  readFileSync(new URL('./fixtures/recorded-transactions.json', import.meta.url), 'utf8')).transactions;
const getId = (hex: string): string => utxolib.Transaction.fromHex(hex, utxolib.networks.verustest).getId();
const tick = () => new Promise((r) => setTimeout(r, 20));

process.env.J41_ALLOW_INSECURE = '1'; // a local server; each test file is a process of its own

const servers: Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise((r) => s.close(r)); }
});

/**
 * A seller's or a buyer's wallet, and Junction41 as a local server: it answers a broadcast with the id of what it got, as
 * a node does. `log` has what happened, in order.
 */
async function wallet({ coins = 2, txidOf = getId, broadcast = undefined as { status: number; body: unknown } | undefined } = {}) {
  const kp = generateKeypair('verustest');
  const log: string[] = [];
  const sent: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const answer = (body: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/v1/tx/utxos') {
        log.push('coins');
        return answer({ data: { utxos: Array.from({ length: coins }, (_, i) => ({ txid: String(i + 1).repeat(64), vout: 0, satoshis: 5_000_000_00, address: kp.address })) } });
      }
      if (req.url === '/v1/tx/info') { log.push('height'); return answer({ data: { blockHeight: 1000 } }); }
      assert.equal(req.url, '/v1/tx/broadcast');
      const { rawhex } = JSON.parse(Buffer.concat(chunks).toString());
      sent.push(rawhex);
      log.push(`broadcast ${txidOf(rawhex)}`);
      return broadcast ? answer(broadcast.body, broadcast.status) : answer({ data: { txid: txidOf(rawhex), status: 'broadcast' } });
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const agent = new J41Agent({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, wif: kp.wif, network: 'verustest' });
  (agent as any).login = async () => { log.push('login'); return 'tok'; };
  (agent.client as any).sleep = async () => {};
  agent.on('payment:sent', (p: { txid: string }) => log.push(`sent ${p.txid}`));
  return { agent, kp, log, sent };
}
type Wallet = Awaited<ReturnType<typeof wallet>>;
const inputsOf = (hex: string): string[] => utxolib.Transaction.fromHex(hex, utxolib.networks.verustest).ins
  .map((i: any) => `${Buffer.from(i.hash).reverse().toString('hex')}:${i.index}`);

const SENDS: Array<[string, (w: Wallet, opts?: object) => Promise<string>]> = [
  ['sendMultiPayment', (w, opts) => w.agent.sendMultiPayment([{ address: w.kp.address, amount: 1 }, { address: w.kp.address, amount: 0.05 }], opts)],
  ['sendCurrency', (w, opts) => w.agent.sendCurrency(w.kp.address, 1, opts)],
];

for (const [name, send] of SENDS) {
  describe(`${name} with onBuilt`, () => {
    it('gives the id after signing, waits for it to be written down, and only then sends', async () => {
      const w = await wallet();
      const txid = await send(w, { onBuilt: async (id: string) => { w.log.push(`built ${id}`); await tick(); w.log.push('written'); } });
      assert.match(txid, /^[0-9a-f]{64}$/);
      assert.deepEqual(w.log, ['login', 'coins', 'height', `built ${txid}`, 'written', `broadcast ${txid}`, `sent ${txid}`]);
    });

    it('may be a plain function, and is called once', async () => {
      const w = await wallet();
      const ids: string[] = [];
      assert.equal(await send(w, { onBuilt: (id: string) => { ids.push(id); } }), ids[0]);
      assert.equal(ids.length, 1);
    });

    for (const [how, onBuilt] of [
      ['a throw', () => { throw new Error('the disk is full'); }],
      ['a promise that rejects', async () => { await tick(); throw new Error('the disk is full'); }],
    ] as const) {
      it(`${how}: nothing is sent, the error says so, and the next payment can use the same coins`, async () => {
        const w = await wallet({ coins: 1 });
        await assert.rejects(send(w, { onBuilt }), (e: any) => {
          assert.equal(e.message, 'the disk is full');
          assert.equal('broadcastAmbiguous' in e, false);
          assert.equal('txid' in e, false);
          return true;
        });
        assert.deepEqual([w.sent, w.log], [[], ['login', 'coins', 'height']]);
        const txid = await send(w); // the one coin there is
        assert.deepEqual([w.sent.length, getId(w.sent[0]), inputsOf(w.sent[0])], [1, txid, [`${'1'.repeat(64)}:0`]]);
      });
    }

    it('a payment that waits behind it doesn\'t take its coins', async () => {
      const w = await wallet();
      const built: string[] = [];
      const onBuilt = async (id: string) => { await tick(); built.push(id); };
      const ids = await Promise.all([send(w, { onBuilt }), send(w, { onBuilt })]);
      assert.deepEqual(built, ids);
      assert.notEqual(ids[0], ids[1]);
      const inputs = w.sent.flatMap(inputsOf);
      assert.equal(new Set(inputs).size, inputs.length, `one coin twice: ${inputs}`);
    });

    it('an answer that says nothing: the error has the id that was written down', async () => {
      const w = await wallet({ broadcast: { status: 502, body: {} } });
      let id = '';
      await assert.rejects(send(w, { onBuilt: (x: string) => { id = x; } }), (e: any) => {
        assert.ok(e instanceof J41Error);
        assert.deepEqual([e.broadcastAmbiguous, e.txid], [true, id]);
        return true;
      });
    });

    it('without it everything is as before, in the same order', async () => {
      for (const opts of [undefined, {}]) {
        const w = await wallet();
        const txid = await send(w, opts);
        assert.deepEqual(w.log, ['login', 'coins', 'height', `broadcast ${txid}`, `sent ${txid}`]);
      }
    });

    it('the id is the one the network uses: on transactions that a node has given their ids', async () => {
      const builder = name === 'sendCurrency' ? 'buildPayment' : 'buildMultiPayment';
      const original = payment[builder];
      const ids = new Map(recorded.map((t) => [t.hex, t.txid]));
      assert.equal(ids.size, 5);
      try {
        for (const { txid, hex } of recorded) {
          const w = await wallet({ txidOf: (rawhex) => ids.get(rawhex)! }); // the node's answer, not worked out here
          payment[builder] = () => ({ rawhex: hex, spentUtxos: [], changeUtxo: null });
          let told = '';
          assert.equal(await send(w, { onBuilt: (id: string) => { told = id; } }), txid);
          assert.equal(told, txid);
        }
      } finally { payment[builder] = original; }
    });
  });
}
