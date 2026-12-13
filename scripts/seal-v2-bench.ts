/**
 * seal-v2 cost check: median time per operation pair, on this machine, single thread.
 *   npx tsx scripts/seal-v2-bench.ts
 */
import { randomBytes } from 'crypto';
import { ed25519 } from '@noble/curves/ed25519';
import { generateSealKeys } from '../src/crypto/seal-v2/keys';
import { wrapSecret, unwrapSecret } from '../src/crypto/seal-v2/wrap';
import { deriveDirectionKeys, sealFrame, openFrame, ReplayWindow, MAX_FRAME_PLAINTEXT } from '../src/crypto/seal-v2/frame';
import { encodeFrame, decodeFrame } from '../src/crypto/seal-v2/wire';

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function time(n: number, fn: (i: number) => Promise<void> | void): Promise<number> {
  for (let i = 0; i < 5; i++) await fn(i);
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = process.hrtime.bigint();
    await fn(i);
    xs.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  return median(xs);
}

async function main() {
  const A = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
  const B = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
  const k = await generateSealKeys(new Uint8Array(randomBytes(32)), { fromIAddr: A, toIAddr: B, index: 0 });
  const ctx = { jobRef: 'bench', senderIAddr: A, recipientIAddr: B, recipientKeyId: k.pub.keyId, purpose: 'bench' };
  const keys = deriveDirectionKeys(new Uint8Array(randomBytes(32)));
  const signSecret = new Uint8Array(randomBytes(32));
  const senderPub = ed25519.getPublicKey(signSecret);
  const results: Record<string, string> = {};
  results['generateSealKeys'] = (await time(50, async (i) => {
    await generateSealKeys(new Uint8Array(randomBytes(32)), { fromIAddr: A, toIAddr: B, index: i });
  })).toFixed(2);
  results['wrapSecret + unwrapSecret'] = (await time(100, async () => {
    const w = await wrapSecret(new Uint8Array(randomBytes(32)), k.pub, ctx);
    await unwrapSecret(w, k, ctx);
  })).toFixed(2);
  for (const [label, size] of [['256 B', 200], ['16 KB', MAX_FRAME_PLAINTEXT]] as const) {
    const window = new ReplayWindow(4096);
    const pt = new Uint8Array(randomBytes(size));
    results[`sealFrame + wire + openFrame, ${label}`] = (await time(300, (i) => {
      const f = sealFrame({ key: keys.b2s, signSecret, header: { channel: 'bench', dir: 'b2s', seq: i, requestId: `r${i}` }, plaintext: pt });
      openFrame(decodeFrame(encodeFrame(f)), { key: keys.b2s, senderPub, window: new ReplayWindow(64), expect: { channel: 'bench', dir: 'b2s' } });
      void window;
    })).toFixed(2);
  }
  console.log(`node ${process.version}, ${process.platform}/${process.arch}; median ms per operation:`);
  for (const [k2, v] of Object.entries(results)) console.log(`  ${k2}: ${v} ms`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
