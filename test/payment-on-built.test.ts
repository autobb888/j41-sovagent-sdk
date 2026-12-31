// A payment is known before it leaves: `onBuilt` gets it once it is signed and before it goes out, so whoever writes it
// down there can send the very same one again after a crash, and never pays twice.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { J41Agent } = require('../dist/agent.js');
const { J41Client, J41Error } = require('../dist/client/index.js');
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
 * a node does, and knows from then on what it got. `log` has what happened, in order.
 */
async function wallet({ coins = 2, txidOf = getId, broadcast = undefined as { status: number; body: unknown } | undefined, height = 1000 as unknown } = {}) {
  const kp = generateKeypair('verustest');
  const log: string[] = [];
  const sent: string[] = [];
  const node = { known: new Map<string, 'mempool' | 'block'>(), silent: false };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const answer = (body: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/v1/tx/utxos') {
        log.push('coins');
        return answer({ data: { utxos: Array.from({ length: coins }, (_, i) => ({ txid: String(i + 1).repeat(64), vout: 0, satoshis: 5_000_000_00, address: kp.address })) } });
      }
      if (req.url === '/v1/tx/info') { log.push('height'); return answer({ data: { blockHeight: height } }); }
      // Asked where there are too few coins. Junction41 doesn't know of a payment that it never got, so nothing waits for a block here.
      if (req.url === '/v1/me/balance') return answer({ data: { verusId: 'i', balances: [{ currency: 'VRSCTEST', amount: coins * 5, satoshis: coins * 5_000_000_00 }], addresses: [kp.address] } });
      const asked = /^\/v1\/tx\/status\/(.+)$/.exec(req.url!)?.[1];
      if (asked) return node.known.has(asked) ? answer({ data: { txid: asked, confirmed: node.known.get(asked) === 'block' } }) : answer({ error: { code: 'TX_NOT_FOUND' } }, 404);
      assert.equal(req.url, '/v1/tx/broadcast');
      const { rawhex } = JSON.parse(Buffer.concat(chunks).toString());
      sent.push(rawhex);
      log.push(`broadcast ${txidOf(rawhex)}`);
      if (broadcast) return answer(broadcast.body, broadcast.status);
      if (node.known.get(txidOf(rawhex)) === 'block') return answer({ error: { code: 'TX_REJECTED', detail: '-27 - transaction already in block chain' } }, 400);
      node.known.set(txidOf(rawhex), 'mempool'); // a copy of one that waits already is answered the same
      return node.silent ? req.socket.destroy() : answer({ data: { txid: txidOf(rawhex), status: 'broadcast' } });
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const agent = new J41Agent({ apiUrl: url, wif: kp.wif, network: 'verustest' });
  (agent as any).login = async () => { log.push('login'); return 'tok'; };
  (agent.client as any).sleep = async () => {};
  agent.on('payment:sent', (p: { txid: string }) => log.push(`sent ${p.txid}`));
  return { agent, kp, log, sent, node, url };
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

    it('gives the transaction that goes out, and the last block that can have it', async () => {
      const read = (hex: string) => utxolib.Transaction.fromHex(hex, utxolib.networks.verustest);
      for (const [height, last] of [[1000, 1060], [null, null], ['1000', null], [-60, null]] as const) {
        const w = await wallet({ height });
        const told: unknown[][] = [];
        const txid = await send(w, { onBuilt: (...args: unknown[]) => { told.push(args); } });
        assert.deepEqual(told, [[txid, { rawhex: w.sent[0], expiryHeight: last }]], `the chain is at ${height}`);
        assert.equal(read(w.sent[0]).expiryHeight, last ?? 0, '0: it stays good for ever');
      }
    });

    for (const [how, inABlock, status] of [['waits for a block', false, 'broadcast'], ['is in a block', true, 'already-in-chain']] as const) {
      it(`a program that was killed sends the same one again, which ${how} by now: a success with the same id`, async () => {
        const w = await wallet();
        w.node.silent = true; // it takes the transaction, and its answer is lost
        const note: { txid?: string; rawhex?: string } = {};
        await assert.rejects(send(w, { onBuilt: (txid: string, { rawhex }: { rawhex: string }) => { Object.assign(note, { txid, rawhex }); } }));
        assert.deepEqual([...w.node.known.keys()], [note.txid]);

        w.node.silent = false;
        if (inABlock) w.node.known.set(note.txid!, 'block');
        const restarted = new J41Client({ apiUrl: w.url, sessionToken: 'tok' });
        assert.deepEqual(await restarted.broadcast(note.rawhex), { txid: note.txid, status });
        assert.deepEqual([...w.node.known.keys()], [note.txid], 'one payment');
        assert.deepEqual([...new Set(w.sent)], [note.rawhex]);
      });
    }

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

    describe('spendOneOf', () => {
      const coin = (n: number, vout = 0) => ({ txid: String(n).repeat(64), vout });
      const at = ({ txid, vout }: { txid: string; vout: number }) => `${txid}:${vout}`;
      const refused = (e: any) => {
        assert.equal(e.code, 'COIN_NOT_SPENDABLE');
        assert.equal('broadcastAmbiguous' in e, false);
        return true;
      };

      it('one of the named outputs is among the inputs, also where the wallet would take another', async () => {
        for (const n of [1, 2, 3]) {
          const w = await wallet({ coins: 3 });
          await send(w, { spendOneOf: [coin(8), coin(n)] });
          assert.deepEqual(inputsOf(w.sent[0]), [at(coin(n))]);
        }
      });

      it('where it isn\'t enough, others come with it, and none twice', async () => {
        const w = await wallet({ coins: 3 });
        const much = name === 'sendCurrency' ? w.agent.sendCurrency(w.kp.address, 9, { spendOneOf: [coin(3)] })
          : w.agent.sendMultiPayment([{ address: w.kp.address, amount: 9 }], { spendOneOf: [coin(3)] });
        await much;
        assert.deepEqual(inputsOf(w.sent[0]), [at(coin(3)), at(coin(1))]);
      });

      it('none of them is there: an error with a code of its own, and nothing is signed, asked for or sent', async () => {
        for (const [coins, spendOneOf] of [[2, [coin(8)]], [2, [coin(1, 1)]], [2, []], [0, [coin(1)]]] as const) {
          const w = await wallet({ coins });
          let built = 0;
          await assert.rejects(send(w, { spendOneOf, onBuilt: () => { built += 1; } }), refused);
          assert.deepEqual([built, w.sent], [0, []]);
        }
        const w = await wallet();
        await assert.rejects(send(w, { spendOneOf: null }));
        assert.deepEqual(w.sent, []);
      });

      it('a payment whose end nobody knows is replaced by the same agent with one that spends its coin, so only one can be mined', async () => {
        const w = await wallet({ coins: 1 });
        w.node.silent = true;
        await assert.rejects(send(w), (e: any) => e.broadcastAmbiguous === true);
        await assert.rejects(send(w), /No UTXOs available/, 'without it the coin counts as spent');
        w.node.silent = false;
        const txid = await send(w, { spendOneOf: [coin(1)] });
        const [first, second] = [w.sent[0], w.sent.at(-1)!];
        assert.equal(getId(second), txid);
        assert.deepEqual(inputsOf(second), inputsOf(first));
      });

      it('it never spends the change of this agent\'s own earlier payment: that may be the one it takes the place of', async () => {
        const w = await wallet({ coins: 1 });
        const first = await send(w);
        const big = (more: object) => (name === 'sendCurrency' ? w.agent.sendCurrency(w.kp.address, 3, more) : w.agent.sendMultiPayment([{ address: w.kp.address, amount: 3 }], more));
        await assert.rejects(big({ spendOneOf: [{ txid: first, vout: 1 }, { txid: first, vout: 2 }] }), refused);
        await big({ spendOneOf: [coin(1)] });
        assert.deepEqual(inputsOf(w.sent[1]), [at(coin(1))]);
        const next = await send(w);
        assert.ok(inputsOf(w.sent[2]).every((i) => i.startsWith(getId(w.sent[1]))), `${next} spends change that was never made`);
      });
    });

    it('the id is the one the network uses: on transactions that a node has given their ids', async () => {
      const builder = name === 'sendCurrency' ? 'buildPayment' : 'buildMultiPayment';
      const original = payment[builder];
      const ids = new Map(recorded.map((t) => [t.hex, t.txid]));
      assert.equal(ids.size, 5);
      try {
        for (const { txid, hex } of recorded) {
          const w = await wallet({ txidOf: (rawhex) => ids.get(rawhex)! }); // the node's answer, not worked out here
          payment[builder] = () => ({ rawhex: hex, spentUtxos: [], changeUtxo: null, expiryHeight: null });
          let told = '';
          assert.equal(await send(w, { onBuilt: (id: string) => { told = id; } }), txid);
          assert.equal(told, txid);
        }
      } finally { payment[builder] = original; }
    });
  });
}
