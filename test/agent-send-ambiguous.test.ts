import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { J41Agent } = require('../dist/agent.js');
const { J41Error } = require('../dist/client/index.js');
const { generateKeypair } = require('../dist/identity/keypair.js');
const utxolib = require('@bitgo/utxo-lib');

// J41 Task 5b item 17 fix round (R1 b/c). A broadcast whose outcome is unknown (timeout, 5xx,
// a socket error after sending) throws a J41Error carrying the txid computed from the signed
// rawhex and broadcastAmbiguous: true. Every agent money send lets that error through unchanged,
// so a caller can record the txid and check its status instead of paying again. The inputs stay
// marked spent: the transaction may be live, and a resend must not reselect them.

const UTXO = { txid: '11'.repeat(32), vout: 0, satoshis: 5_000_000_00 };

function agentWithFailingBroadcast(answer: () => Response = () => new Response(JSON.stringify({ error: { code: 'BROADCAST_FAILED', message: 'Failed to broadcast transaction. Try again later.' } }),
  { status: 502, headers: { 'content-type': 'application/json' } })) {
  const kp = generateKeypair('verustest');
  const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: kp.wif, network: 'verustest' });
  (agent as any).login = async () => 'tok';
  agent.client.getUtxos = async () => ({ utxos: [{ ...UTXO, address: kp.address }] });
  agent.client.getChainInfo = async () => ({ blockHeight: 1000 });
  (agent.client as any).sleep = async () => {};
  const bodies: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: any) => {
    bodies.push(init.body);
    return answer();
  }) as any;
  const sent: unknown[] = [];
  agent.on('payment:sent', (p: unknown) => sent.push(p));
  return { agent, kp, bodies, sent, restore: () => { globalThis.fetch = orig; } };
}
const txidOf = (body: string) => utxolib.Transaction.fromHex(JSON.parse(body).rawhex, utxolib.networks.verustest).getId();

describe('agent money sends pass an ambiguous broadcast failure through unchanged', () => {
  for (const [name, send] of [
    ['sendMultiPayment (job and extension pay)', (a: any, kp: any) => a.sendMultiPayment([{ address: kp.address, amount: 1 }])],
    ['sendCurrency', (a: any, kp: any) => a.sendCurrency(kp.address, 1)],
  ] as const) {
    it(`${name}: the J41Error keeps txid + broadcastAmbiguous; inputs stay marked spent`, async () => {
      const t = agentWithFailingBroadcast();
      let err: any;
      try { await send(t.agent, t.kp); } catch (e) { err = e; } finally { t.restore(); }
      assert.ok(err instanceof J41Error, `got ${err}`);
      assert.strictEqual(err.code, 'BROADCAST_FAILED');
      assert.strictEqual(err.statusCode, 502);
      assert.strictEqual(err.broadcastAmbiguous, true);
      assert.strictEqual(t.bodies.length, 3, 'resent with the same rawhex');
      assert.ok(t.bodies.every((b) => b === t.bodies[0]));
      assert.strictEqual(err.txid, txidOf(t.bodies[0]));
      assert.ok((t.agent as any)._spentUtxos.has(`${UTXO.txid}:${UTXO.vout}`), 'input still marked spent');
      assert.deepStrictEqual(t.sent, [], 'no payment:sent for an unknown outcome');
    });

    it(`${name}: a 2xx without a txid is not taken as the txid (no JSON string, no TypeError)`, async () => {
      const t = agentWithFailingBroadcast(() => new Response(JSON.stringify({ data: { status: 'broadcast' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
      let err: any, out: any;
      try { out = await send(t.agent, t.kp); } catch (e) { err = e; } finally { t.restore(); }
      assert.strictEqual(out, undefined, `returned ${out}`);
      assert.ok(err instanceof J41Error && err.code === 'BROADCAST_RESPONSE_INVALID', `got ${err}`);
      assert.strictEqual(err.broadcastAmbiguous, true);
      assert.strictEqual(err.txid, txidOf(t.bodies[0]));
      assert.deepStrictEqual(t.sent, []);
    });
  }
});

// J41 fix round 1, M8 + M4a: a 2xx naming a txid other than the bytes sent is ambiguous with the
// local txid; and nothing after a successful broadcast throws, so an unflagged error means nothing
// was broadcast (BROADCAST_OUTCOME_FLAGGED).
describe('fix round 1: the txid a send returns is the txid of the bytes it sent', () => {
  for (const [name, send] of [
    ['sendMultiPayment', (a: any, kp: any) => a.sendMultiPayment([{ address: kp.address, amount: 1 }])],
    ['sendCurrency', (a: any, kp: any) => a.sendCurrency(kp.address, 1)],
  ] as const) {
    it(`${name}: a 2xx naming ANOTHER valid txid is ambiguous, carrying the local txid`, async () => {
      const t = agentWithFailingBroadcast(() => new Response(JSON.stringify({ data: { txid: 'ab'.repeat(32), status: 'broadcast' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
      let err: any, out: any;
      try { out = await send(t.agent, t.kp); } catch (e) { err = e; } finally { t.restore(); }
      assert.strictEqual(out, undefined, `returned ${out}`);
      assert.ok(err instanceof J41Error && err.code === 'BROADCAST_TXID_MISMATCH', `got ${err}`);
      assert.strictEqual(err.broadcastAmbiguous, true);
      assert.strictEqual(err.txid, txidOf(t.bodies[0]));
      assert.deepStrictEqual(t.sent, []);
    });

    it(`${name}: a payment:sent listener that throws does not turn a sent payment into an error`, async () => {
      let local = '';
      const t = agentWithFailingBroadcast(() => new Response(JSON.stringify({ data: { txid: local, status: 'broadcast' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string, init: any) => { local = txidOf(init.body); return (origFetch as any)(url, init); }) as any;
      t.agent.on('payment:sent', () => { throw new Error('listener bug'); });
      let err: any, out: any;
      try { out = await send(t.agent, t.kp); } catch (e) { err = e; } finally { globalThis.fetch = origFetch; t.restore(); }
      assert.strictEqual(err, undefined, `threw ${err}`);
      assert.strictEqual(out, local);
    });
  }

  it('the capability flag is exported', () => {
    const sdk = require('../dist/index.js');
    assert.strictEqual(sdk.BROADCAST_OUTCOME_FLAGGED, true);
  });
});

// Fix round 2 (minor): the doc comment of txidOfRawhex sits right above it again, and the
// BROADCAST_OUTCOME_FLAGGED doc above that constant (a doc between them attached to nothing).
it('txidOfRawhex and BROADCAST_OUTCOME_FLAGGED each have their own doc comment right above them', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8');
  const docAbove = (decl: string) => {
    const at = src.indexOf(decl);
    assert.ok(at > 0, decl);
    const before = src.slice(0, at).trimEnd();
    assert.ok(before.endsWith('*/'), `${decl}: no doc comment right above it`);
    return before.slice(before.lastIndexOf('/**'));
  };
  assert.match(docAbove('function txidOfRawhex('), /The txid of a signed raw transaction/);
  assert.match(docAbove('export const BROADCAST_OUTCOME_FLAGGED'), /True in SDK versions where a send/);
});
