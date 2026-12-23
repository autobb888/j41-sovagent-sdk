/** What the tests of sealed hires share: who hires whom, random numbers that are the same each time, and a store in memory. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const BUYER = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
export const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
export const h64 = (c: string) => c.repeat(64 / c.length);

/** "Random" bytes that come from a name, in the order in which they are asked for. For tests and vectors only. */
export function fixedRandom(name: string): (n: number) => Uint8Array {
  let i = 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let at = 0, block = 0; at < n; at += 32, block++) {
      out.set(createHash('sha256').update(`${name}/${i}/${block}`).digest().subarray(0, Math.min(32, n - at)), at);
    }
    i++;
    return out;
  };
}

/** The refusal has this code, a sentence for a person, and nothing of what was refused. */
export function refused(code: string, field?: string, secrets: string[] = []) {
  return (e: any) => {
    assert.equal(e?.name, 'SealedHireError', String(e?.stack ?? e));
    assert.equal(e.code, code);
    if (field !== undefined) assert.equal(e.field, field);
    assert.match(e.message, /^[A-Z][^]*\.$/);
    for (const s of secrets) assert.ok(!`${e.message} ${e.stack} ${JSON.stringify(e)}`.includes(s), 'the refusal says too much');
    return true;
  };
}

/** One character of a text changed, so that it is still of the same form. */
export function changed(s: string, at = Math.floor(s.length / 2)): string {
  return s.slice(0, at) + (s[at] === 'a' ? 'b' : 'a') + s.slice(at + 1);
}
