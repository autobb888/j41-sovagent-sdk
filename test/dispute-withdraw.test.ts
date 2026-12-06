/**
 * withdrawDispute (J41 WS5 review round 2, #8): the buyer can withdraw an unanswered dispute.
 * The platform verifies `J41-DISPUTE-WITHDRAW|Job:<FULL job_hash>|Ts:<ts>`
 * (junction41 src/api/routes/jobs.ts generateDisputeWithdrawMessage), so the SDK must sign
 * exactly those bytes — never a 16-char truncation.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { buildDisputeWithdrawMessage } from '../src/index.js';
import { generateKeypair } from '../src/identity/keypair.js';
import { verifyMessage } from '../src/identity/signer.js';

const JOB_HASH = 'c3f1a9e2b7d04c5a8e6f1b2a3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d';
const TS = 1_765_000_000;
// Golden: the exact bytes the platform rebuilds and verifies.
const GOLDEN = `J41-DISPUTE-WITHDRAW|Job:${JOB_HASH}|Ts:${TS}`;

function withNow<T>(seconds: number, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => seconds * 1000 + 123;
  return fn().finally(() => { Date.now = real; });
}

describe('withdrawDispute', () => {
  it('buildDisputeWithdrawMessage is the golden canonical string (full job hash)', () => {
    assert.equal(buildDisputeWithdrawMessage(JOB_HASH, TS), GOLDEN);
    assert.equal(buildDisputeWithdrawMessage(JOB_HASH, TS),
      'J41-DISPUTE-WITHDRAW|Job:c3f1a9e2b7d04c5a8e6f1b2a3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d|Ts:1765000000');
  });

  it('signs the golden message with a remote signer and posts { timestamp, signature } to /dispute/withdraw', async () => {
    const signed: string[] = [];
    const signer = {
      async signMessage(m: string) { signed.push(m); return 'sig-golden'; },
      async signBrokered() { throw new Error('withdraw must not use the broker'); },
    };
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', signer: signer as any, identityName: 'buyer@', iAddress: 'iBuyer' });
    const posts: { method: string; path: string; body: any }[] = [];
    (agent.client as any).getJob = async (id: string) => ({ id, jobHash: JOB_HASH, status: 'disputed' });
    (agent.client as any).request = async (method: string, path: string, body: any) => {
      posts.push({ method, path, body });
      return { status: 'ok', action: 'withdrawn', warning: 'w' };
    };
    const events: unknown[] = [];
    agent.on('dispute:withdrawn', (e: unknown) => events.push(e));
    const res = await withNow(TS, () => agent.withdrawDispute('job/1'));
    assert.deepEqual(signed, [GOLDEN]);
    assert.deepEqual(posts, [{ method: 'POST', path: '/v1/jobs/job%2F1/dispute/withdraw', body: { timestamp: TS, signature: 'sig-golden' } }]);
    assert.deepEqual(res, { status: 'ok', action: 'withdrawn', warning: 'w' });
    assert.deepEqual(events, [{ jobId: 'job/1' }]);
  });

  it('with a WIF, the posted signature verifies over the golden bytes against the signing address', async () => {
    const kp = generateKeypair('verustest');
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: kp.wif, network: 'verustest' } as any);
    let body: any = null;
    (agent.client as any).getJob = async (id: string) => ({ id, jobHash: JOB_HASH, status: 'disputed' });
    (agent.client as any).request = async (_m: string, _p: string, b: any) => { body = b; return { status: 'ok', action: 'withdrawn', warning: '' }; };
    await withNow(TS, () => agent.withdrawDispute('j1'));
    assert.equal(body.timestamp, TS);
    assert.equal(verifyMessage(GOLDEN, kp.address, body.signature), true);
    assert.equal(verifyMessage(`J41-DISPUTE-WITHDRAW|Job:${JOB_HASH.slice(0, 16)}|Ts:${TS}`, kp.address, body.signature), false, 'not the truncated form');
  });

  it('refuses without a jobHash, and without a signer or WIF', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', signer: { async signMessage() { return 's'; } } as any });
    (agent.client as any).getJob = async (id: string) => ({ id, status: 'disputed' });
    await assert.rejects(() => agent.withdrawDispute('j1'), /missing jobHash/);
    const bare = new J41Agent({ apiUrl: 'https://api.example.com' });
    await assert.rejects(() => bare.withdrawDispute('j1'), /WIF or remote signer/);
  });
});
