/**
 * A record that stands on chain, after its signer changed its keys: checked with the keys of its signing height, and only if it was
 * mined before the change. The signatures here are made with made-up keys; the history of the signer has the form that a node gives.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { authenticityDatahash, verifyAuthenticitySnapshot } from '../src/authenticity/verify';
import { J41Client } from '../src/client';
import { generateKeypair } from '../src/identity/keypair';
import { jcsDatahash, signDatahashOffline, verifyWitness } from '../src/identity/witness-verify';

const PLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const [OLD, NEW, SECOND] = [1, 2, 3].map(() => generateKeypair('verustest'));
const BORN = 100_000;
const CHANGED = 500_000;
const SIGNED = 400_000;

const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'witness-golden.json'), 'utf8'));
const { seller } = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'authenticity-view-golden.json'), 'utf8')).public.data;

const witnessOver = (datahashHex: string, height: number, wif: string, network: 'verus' | 'verustest' = 'verustest') => ({
  schemaVersion: 1, signedBy: PLATFORM, signedByName: 'agentplatform@', signatureHeight: height, algorithm: 'verusid-signdata-sha256',
  signature: signDatahashOffline({ wif, signerIAddress: PLATFORM, datahashHex, blockHeight: height, network }),
});
const update = (height: number, { keys = [OLD.address], threshold = 1, flags = 0, id = PLATFORM, content = {} } = {}) => ({
  height, blockhash: '00', output: { txid: 'ab'.repeat(32), voutnum: 0 },
  identity: { identityaddress: id, name: 'agentplatform', flags, primaryaddresses: keys, minimumsignatures: threshold, contentmultimap: content },
});
const CHANGE = update(CHANGED, { keys: [NEW.address] });

/** A Junction41 whose platform identity has these updates, and as its keys those of the last one. */
function world(...updates: any[]) {
  const asked: any[] = [];
  const last = updates.at(-1).identity;
  return {
    asked,
    async getIdentityKeys(id: string) {
      asked.push('keys');
      return { iaddress: id, name: 'agentplatform.VRSCTEST@', primaryAddresses: last.primaryaddresses, minimumSignatures: last.minimumsignatures };
    },
    async getIdentityHistory(params: any) {
      asked.push(params);
      return { data: { history: updates.filter((u) => !(u.height < params.heightStart || u.height > params.heightEnd)) } };
    },
  };
}

type Check = (w: any, over: { at?: number; wif?: string; network?: 'verus' | 'verustest'; onChain?: any; break?: (witness: any) => void }) => Promise<{ verified: boolean; reason?: string }>;
const CHECKS: Record<string, Check> = {
  verifyWitness: (w, { at = SIGNED, wif = OLD.wif, network, onChain, break: spoil }) => {
    const witness = witnessOver(jcsDatahash(golden.record), at, wif, network);
    spoil?.(witness);
    return verifyWitness(golden.record, witness, w, network, { platformIAddress: PLATFORM, ...(onChain && { onChain }) });
  },
  verifyAuthenticity: (w, { at = SIGNED, wif = OLD.wif, network, onChain, break: spoil }) => {
    const { signature: _s, signedPayload: _p, datahash: _d, ...fields } = seller;
    const witness = witnessOver(authenticityDatahash(fields), at, wif, network);
    spoil?.(witness);
    return verifyAuthenticitySnapshot({ ...fields, witness }, w, { network, platformIAddress: PLATFORM, ...(onChain && { onChain }) });
  },
};

const pin = process.env.J41_PLATFORM_SIGNER;
delete process.env.J41_PLATFORM_SIGNER;
afterEach(() => { delete process.env.J41_PLATFORM_SIGNER; });
process.on('exit', () => { if (pin !== undefined) process.env.J41_PLATFORM_SIGNER = pin; });

for (const [name, check] of Object.entries(CHECKS)) {
  describe(name, () => {
    const says = async (expected: true | string, w: any, over: Parameters<Check>[1]) => {
      const { verified, reason } = await check(w, over);
      assert.deepEqual([verified, reason], expected === true ? [true, undefined] : [false, expected]);
    };
    const changed = () => world(update(BORN), CHANGE);

    it('without the option the keys of today count, and the history isn\'t asked for', async () => {
      const w = changed();
      await says('insufficient_signatures: 0/1', w, {});
      await says(true, w, { at: CHANGED + 10, wif: NEW.wif });
      assert.deepEqual(w.asked, ['keys', 'keys']);
    });

    it('one from before the change is right, whatever else the identity wrote', async () => {
      const w = world(update(BORN), update(SIGNED - 5, { content: { a: ['01'] } }), update(SIGNED + 5, { content: { b: ['02'] } }), CHANGE);
      await says(true, w, { onChain: { minedAt: SIGNED + 7 } });
      await says(true, w, { onChain: { minedAt: CHANGED - 1 } });
      assert.ok(!w.asked.includes('keys'));
    });

    it('one that was mined with the change or after it isn\'t, however old it says it is', async () => {
      await says('keys_changed_before_mined', changed(), { onChain: { minedAt: CHANGED } });
      await says('keys_changed_before_mined', changed(), { onChain: { minedAt: CHANGED + 90_000 } });
      // Changed and changed back: it isn't known who had the key in between.
      await says('keys_changed_before_mined', world(update(BORN), CHANGE, update(CHANGED + 5)), { onChain: { minedAt: CHANGED + 9 } });
    });

    it('neither is one that was signed with a key of another time', async () => {
      await says('insufficient_signatures: 0/1', changed(), { wif: NEW.wif, onChain: { minedAt: SIGNED + 1 } });
      await says('insufficient_signatures: 0/1', changed(), { at: CHANGED, onChain: { minedAt: CHANGED + 1 } });
      await says(true, changed(), { at: CHANGED, wif: NEW.wif, onChain: { minedAt: CHANGED + 1 } });
    });

    it('a new number of signatures is a change, and so is revoking', async () => {
      const both = { keys: [OLD.address, SECOND.address] };
      await says('insufficient_signatures: 1/2', world(update(BORN, { ...both, threshold: 2 })), { onChain: { minedAt: SIGNED + 1 } });
      await says('keys_changed_before_mined', world(update(BORN, both), update(SIGNED + 2, { ...both, threshold: 2 })), { onChain: { minedAt: SIGNED + 3 } });
      await says('keys_changed_before_mined', world(update(BORN), update(SIGNED + 2, { flags: 0x8000 })), { onChain: { minedAt: SIGNED + 3 } });
      await says('signer_revoked', world(update(BORN), update(SIGNED - 2, { flags: 0x8000 })), { onChain: { minedAt: SIGNED + 3 } });
      await says(true, world(update(BORN, both), update(SIGNED + 2, { keys: [SECOND.address, OLD.address] })), { onChain: { minedAt: SIGNED + 3 } });
    });

    it('asks for the last blocks before the signature first, and for all only if nothing is there', async () => {
      const often = world(update(BORN), update(SIGNED - 20), CHANGE);
      await says(true, often, { onChain: { minedAt: SIGNED + 7 } });
      assert.deepEqual(often.asked, [{ identity: PLATFORM, heightStart: SIGNED - 10_000, heightEnd: SIGNED + 7 }]);
      const seldom = changed();
      await says(true, seldom, { onChain: { minedAt: SIGNED + 7 } });
      assert.deepEqual(seldom.asked.map((a) => a.heightStart), [SIGNED - 10_000, 0]);
      await says('signer_unknown_at_height', world(update(SIGNED + 1)), { onChain: { minedAt: SIGNED + 7 } });
    });

    it('refuses heights that can\'t be, before it asks anybody', async () => {
      const w = changed();
      await says('mined_before_signed', w, { onChain: { minedAt: SIGNED - 1 } });
      for (const minedAt of [0, -1, 1.5, NaN, '400001', undefined]) await says('mined_at_invalid', w, { onChain: { minedAt } });
      await says('signature_height_missing', w, { onChain: { minedAt: SIGNED + 1 }, break: (x) => { delete x.signatureHeight; } });
      await says('height_mismatch', world(update(BORN)), { onChain: { minedAt: SIGNED + 1 }, break: (x) => { x.signatureHeight = SIGNED - 1; } });
      assert.deepEqual(w.asked, []);
    });

    it('refuses a history that isn\'t the signer\'s, or in another form', async () => {
      await says('history_malformed', world(update(BORN, { id: 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL' })), { onChain: { minedAt: SIGNED + 1 } });
      for (const history of [null, 'x', [null], [{ height: 5 }], [{ ...update(BORN), height: '100000' }], [update(BORN, { keys: [] })], [update(BORN, { threshold: 0 })]]) {
        await says('history_malformed', {}, { onChain: { minedAt: SIGNED + 1, history: async () => ({ data: { history } }) } });
      }
      await says('no_history_source', {}, { onChain: { minedAt: SIGNED + 1 } });
    });

    it('on mainnet, or with a pinned signer, only your own source counts: this answer of Junction41 isn\'t signed', async () => {
      const w = changed();
      await says('history_not_signed', w, { network: 'verus', onChain: { minedAt: SIGNED + 1 } });
      process.env.J41_PLATFORM_SIGNER = NEW.address;
      await says('history_not_signed', w, { onChain: { minedAt: SIGNED + 1 } });
      assert.deepEqual(w.asked, []);
      const own = changed();
      await says(true, w, { onChain: { minedAt: SIGNED + 1, history: own.getIdentityHistory } });
      await says(true, w, { network: 'verus', onChain: { minedAt: SIGNED + 1, history: own.getIdentityHistory } });
      assert.deepEqual(w.asked, []);
    });

    it('no answer is no yes', async () => {
      const away = async () => { throw Object.assign(new Error('away'), { statusCode: 503, code: 'RPC_UNAVAILABLE' }); };
      const r: any = await check({}, { onChain: { minedAt: SIGNED + 1, history: away } });
      assert.equal(r.verified, false);
      assert.match(r.reason, /away/);
      if (name === 'verifyAuthenticity') assert.deepEqual([r.unavailable, r.error.retryable], [true, true]);
    });
  });
}

it('the client asks Junction41 for the history', async () => {
  const client = new J41Client({ apiUrl: 'https://j41.invalid' });
  const w = world(update(BORN), CHANGE);
  const paths: string[] = [];
  (client as any).request = async (method: string, path: string) => {
    paths.push(`${method} ${path}`);
    const query = new URL(`http://x${path}`).searchParams;
    return w.getIdentityHistory({ heightStart: Number(query.get('heightStart')), heightEnd: Number(query.get('heightEnd')) });
  };
  const { signature: _s, signedPayload: _p, datahash: _d, ...fields } = seller;
  const snapshot = { ...fields, witness: witnessOver(authenticityDatahash(fields), SIGNED, OLD.wif) };
  assert.equal((await client.verifyAuthenticity(snapshot, { network: 'verustest', platformIAddress: PLATFORM, onChain: { minedAt: SIGNED + 1 } })).verified, true);
  assert.deepEqual(paths, [`GET /v1/identity/${PLATFORM}/history?heightStart=${SIGNED - 10_000}&heightEnd=${SIGNED + 1}`, `GET /v1/identity/${PLATFORM}/history?heightStart=0&heightEnd=${SIGNED + 1}`]);
});
