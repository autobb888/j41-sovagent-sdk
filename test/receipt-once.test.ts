/**
 * The receipt of a hire (the job record) is written and paid for once. An identity's content holds only the newest one, so whether an
 * older one is there already stands in its history. The identity, the transactions and the signatures here are real, Junction41 is not.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { J41Agent } from '../src/agent';
import { generateKeypair } from '../src/identity/keypair';
import { keyAddress } from '../src/keys';
import { makeSubDD } from '../src/onboarding/vdxf';
import { withOutput } from './helpers/spent-output';

const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'identity-raw.json'), 'utf8'));
const [OLD, NEW] = [keyAddress('record.job', 'verustest', 'before'), keyAddress('record.job', 'verustest')];
const REVIEW = keyAddress('record.review', 'verustest', 'before');
const TIP = 1_000_000;
const hex = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('hex');
const hash = (n: number) => String(n).repeat(64).slice(0, 64);
const witness = (signature = 'by the key of today') => ({ schemaVersion: 1, signedBy: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', signature, signatureHeight: 1, algorithm: 'verusid-signdata-sha256' });
const receipt = (n: number, over: object = {}) => ({ amount: 1, completedAt: new Date(Date.now() - 86_400_000).toISOString(), jobHash: hash(n), status: 'completed', witness: witness(), ...over });
const item = (id: string, record: object, key = OLD) => ({ id, type: 'job_record', status: 'pending', vdxfData: { [key]: hex(record) } });
const snapshot = (height: number, content: Record<string, unknown>) => ({ height, identity: { identityaddress: FIXTURE.identityData.identity.identityaddress, contentmultimap: content } });

interface World { items: any[]; now?: Record<string, unknown[]>; history?: unknown; coins?: number; ackFails?: boolean }
function world({ items, now = {}, history = [], coins = 1, ackFails = false }: World) {
  const kp = generateKeypair('verustest');
  const identityData = structuredClone(FIXTURE.identityData);
  Object.assign(identityData.identity, { primaryaddresses: [kp.address], contentmultimap: now });
  const agent = new J41Agent({ apiUrl: 'https://j41.invalid', wif: kp.wif, iAddress: identityData.identity.identityaddress, identityName: 'x@', network: 'verustest' } as any);
  const seen = { asked: [] as any[], sent: 0, accepted: [] as Array<[string, string | undefined]>, events: [] as any[] };
  Object.assign(agent.client as any, {
    getInboxItem: async (id: string) => ({ data: items.find((i) => i.id === id) }),
    getIdentityRaw: async () => ({ data: withOutput(identityData) }),
    getUtxos: async () => ({ utxos: Array.from({ length: coins }, (_, i) => ({ txid: 'ab'.repeat(32), vout: i, outputIndex: i, address: kp.address, satoshis: 1_000_000 })) }),
    getChainInfo: async () => ({ blockHeight: TIP }),
    getIdentityHistory: async (o: any, limits: any) => {
      seen.asked.push({ ...o, ...limits });
      if (history instanceof Error) throw history;
      return { data: { history } };
    },
    broadcast: async () => { seen.sent++; return { txid: 'cafe' }; },
    acceptInboxItem: async (id: string, txid?: string) => { if (ackFails) throw new Error('away'); seen.accepted.push([id, txid]); return { data: { success: true, status: 'accepted' } }; },
  });
  agent.on('job_record:accepted', (e: unknown) => seen.events.push(e));
  return { agent, seen };
}
const refs = (...items: any[]) => items.map(({ id, type }) => ({ id, type }));

/** Both ways of taking one receipt: what was sent, and what they say. */
const WAYS: Record<string, (w: ReturnType<typeof world>, it: any) => Promise<{ isFound: boolean; unchecked: string | null; txid: string | null }>> = {
  acceptJobRecord: async ({ agent }, { id }) => {
    const r = await agent.acceptJobRecord(id);
    return { isFound: r.was === 'on_chain', unchecked: r.unchecked, txid: r.txid };
  },
  acceptInboxBatch: async ({ agent }, it) => {
    const r = await agent.acceptInboxBatch(refs(it));
    assert.deepEqual([r.rejected, r.deferred, r.written.map((w) => w.id), r.acked], [[], [], [it.id], [it.id]]);
    return { isFound: r.foundOnChain.includes(it.id), unchecked: r.uncheckedReceipts[0]?.reason ?? null, txid: r.txid };
  },
};

for (const [name, take] of Object.entries(WAYS)) {
  describe(name, () => {
    const paidOnce = async (w: ReturnType<typeof world>, it: any) => {
      assert.deepEqual(await take(w, it), { isFound: true, unchecked: null, txid: null });
      assert.equal(w.seen.sent, 0, 'nothing is sent or paid');
      assert.deepEqual(w.seen.accepted, [[it.id, undefined]], 'and Junction41 hears that it is taken');
      assert.equal(w.seen.events.length, 1);
    };
    const written = async (w: ReturnType<typeof world>, it: any, unchecked: RegExp | null = null) => {
      const r = await take(w, it);
      assert.deepEqual([r.isFound, r.txid], [false, 'cafe']);
      if (unchecked) assert.match(r.unchecked!, unchecked); else assert.equal(r.unchecked, null);
      assert.equal(w.seen.sent, 1);
      assert.deepEqual(w.seen.accepted, [[it.id, 'cafe']]);
    };

    it('one that stands behind a newer one is not paid again', async () => {
      const it1 = item('j1', receipt(1));
      const old = [snapshot(990_000, { [OLD]: [hex(receipt(1))] }), snapshot(995_000, { [OLD]: [hex(receipt(2))] })];
      await paidOnce(world({ items: [it1], now: { [OLD]: [hex(receipt(2))] }, history: old }), it1);
    });

    it('also when it is signed anew, stands under the other name of its key, or in a wrapper', async () => {
      const anew = item('j1', receipt(1, { witness: witness('by a newer key') }), NEW);
      await paidOnce(world({ items: [anew], history: [snapshot(990_000, { [OLD]: [hex(receipt(1))] })] }), anew);
      const wrapped = item('j2', receipt(2));
      await paidOnce(world({ items: [wrapped], history: [snapshot(990_000, { [NEW]: [makeSubDD(NEW, JSON.stringify(receipt(2)))] })] }), wrapped);
    });

    it('nor when it is the one that is there now: then its history isn\'t asked for', async () => {
      const it1 = item('j1', receipt(1, { witness: witness('by a newer key') }));
      const w = world({ items: [it1], now: { [OLD]: [hex(receipt(1))] } });
      await paidOnce(w, it1);
      assert.deepEqual(w.seen.asked, []);
    });

    it('nor does it need a coin for that', async () => {
      const it1 = item('j1', receipt(1));
      await paidOnce(world({ items: [it1], history: [snapshot(990_000, { [OLD]: [hex(receipt(1))] })], coins: 0 }), it1);
    });

    it('a new one is written, and one that stands there without Junction41\'s signature doesn\'t count', async () => {
      const it1 = item('j1', receipt(1));
      await written(world({ items: [it1], history: [snapshot(990_000, { [OLD]: [hex(receipt(2))] })] }), it1);
      const { witness: _, ...bare } = receipt(1);
      await written(world({ items: [it1], history: [snapshot(990_000, { [OLD]: [hex(bare)] }), snapshot(990_001, { [REVIEW]: [hex(receipt(1))] })] }), it1);
    });

    it('an entry with two receipts, or with one that names no hire, is written as before', async () => {
      const there = [snapshot(990_000, { [OLD]: [hex(receipt(1))] })];
      const two = { ...item('j1', {}), vdxfData: { [OLD]: [hex(receipt(1)), hex(receipt(2))] } };
      await written(world({ items: [two], history: there }), two, /names its hire/);
      const nameless = item('j2', receipt(2, { jobHash: '' }));
      await written(world({ items: [nameless], history: [snapshot(990_000, { [OLD]: [hex(receipt(1, { jobHash: '' }))] })] }), nameless, /names its hire/);
    });

    for (const [what, history, why] of [
      ['fails', Object.assign(new Error('verus RPC unavailable'), { code: 'RPC_UNAVAILABLE' }), /verus RPC unavailable/],
      ['answers something else', { of: 'another form' }, /form/],
    ] as const) {
      it(`it is written as before when the history ${what}, and the result says that nobody looked`, async () => {
        const it1 = item('j1', receipt(1));
        await written(world({ items: [it1], history }), it1, why);
      });
    }

    it('asks for no more of the history than a receipt of this age can stand in, and doesn\'t wait for long', async () => {
      const it1 = item('j1', receipt(1)); // a day old: some 1440 blocks
      const w = world({ items: [it1] });
      await take(w, it1);
      assert.equal(w.seen.asked.length, 1);
      const [{ heightStart, deadlineMs, ...rest }] = w.seen.asked;
      assert.deepEqual(rest, {});
      assert.ok(heightStart < TIP - 2 * 1440 && heightStart > TIP - 10_000, String(heightStart));
      assert.ok(deadlineMs > 0 && deadlineMs <= 30_000);
      for (const completedAt of [undefined, 'some day', new Date(Date.now() + 9e8).toISOString()]) {
        const odd = item('j2', receipt(2, { completedAt }));
        const o = world({ items: [odd] });
        await take(o, odd);
        assert.equal(o.seen.asked[0].heightStart, 0, String(completedAt));
      }
    });
  });
}

describe('several at once', () => {
  it('the found one is taken, the new one is written, and one question is enough', async () => {
    const [found, fresh, review] = [item('j1', receipt(1)), item('j2', receipt(2)), { id: 'r', type: 'review', status: 'pending', vdxfData: { [REVIEW]: hex({ jobHash: hash(3), rating: 5 }) } }];
    const w = world({ items: [found, fresh, review], history: [snapshot(990_000, { [OLD]: [hex(receipt(1))] })] });
    const r = await w.agent.acceptInboxBatch(refs(found, fresh, review));
    assert.deepEqual([r.foundOnChain, r.uncheckedReceipts, r.deferred, r.txid], [['j1'], [], [], 'cafe']);
    assert.deepEqual(r.written.map((i) => i.id).sort(), ['j1', 'j2', 'r']);
    assert.equal(w.seen.sent, 1);
    assert.equal(w.seen.asked.length, 1);
  });

  it('what only waits isn\'t called unchecked', async () => {
    const [one, two] = [item('j1', receipt(1)), item('j2', receipt(2))];
    const w = world({ items: [one, two], history: new Error('away') });
    const r = await w.agent.acceptInboxBatch(refs(one, two));
    assert.deepEqual([r.deferred.map((d) => d.id), r.uncheckedReceipts.map((u) => u.id), r.foundOnChain], [['j2'], ['j1'], []]);
  });

  it('without a receipt the history isn\'t asked for', async () => {
    const review = { id: 'r', type: 'review', status: 'pending', vdxfData: { [REVIEW]: hex({ jobHash: hash(3), rating: 5 }) } };
    const w = world({ items: [review], history: new Error('away') });
    const r = await w.agent.acceptInboxBatch(refs(review));
    assert.deepEqual([r.uncheckedReceipts, r.foundOnChain, w.seen.asked], [[], [], []]);
  });

  it('a receipt that is found and whose taking Junction41 doesn\'t hear is asked for again, and still not paid', async () => {
    const it1 = item('j1', receipt(1));
    const w = world({ items: [it1], history: [snapshot(990_000, { [OLD]: [hex(receipt(1))] })], ackFails: true });
    const r = await w.agent.acceptInboxBatch(refs(it1));
    assert.deepEqual([r.ackFailed.map((a) => a.id), w.seen.sent], [['j1'], 0]);
    await assert.rejects(w.agent.acceptJobRecord('j1'), /away/);
    assert.equal(w.seen.sent, 0);
  });
});

it('one that isn\'t waiting any more is said so', async () => {
  const w = world({ items: [{ ...item('j1', receipt(1)), status: 'accepted' }] });
  assert.deepEqual(await w.agent.acceptJobRecord('j1'), { was: 'not_pending', txid: null, unchecked: null });
});
