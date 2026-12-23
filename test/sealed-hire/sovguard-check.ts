/**
 * Holds SovGuard's half to the vectors. scripts/export-sovguard.mjs hands this file over with them, so SovGuard's own test is:
 *
 *   test('sealed questions: the shared vectors', () => checkVectors(half, vectors));
 *
 * `half`: everything that sealed-hire/sovguard/server.ts exports. `vectors`: vectors.json, parsed.
 */
import assert from 'node:assert/strict';

export async function checkVectors(half: any, vectors: any): Promise<void> {
  const V = vectors;
  const h = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'hex'));
  const given = (list: string[]) => {
    const left = [...list];
    return (n: number): Uint8Array => {
      const next = h(left.shift() ?? '');
      assert.equal(next.length, n);
      return next;
    };
  };
  const secrets = (list: any[]) => list.map((k) => ({ ...k, secret: h(k.secret) }));
  const kept = { signing: secrets(V.kept.signing), sealing: secrets(V.kept.sealing) };

  const keys = await half.loadSovguardKeys(kept, V.owner, V.now);
  assert.deepEqual(keys.list, V.list);
  assert.equal(Buffer.from(keys.newest.keyId).toString('hex'), V.sealingKeyId);
  await assert.rejects(half.loadSovguardKeys(kept, { ...V.owner, primaryAddresses: ['RAWwNeTLRg9urgnDPQtPyZ6NRycsmSY2J2'] }, V.now), { code: 'keys_signature' });
  await assert.rejects(half.loadSovguardKeys(kept, V.owner, V.now + 100 * 86_400), { code: 'keys_over' });

  for (const { asked, body, keys: k, words, content, answer } of V.questions) {
    const a = await half.openAsk(body, keys);
    const { what, size, mode, canaries, exceptions, pass, file } = asked;
    assert.deepEqual({ what: a.what, mode: a.mode, canaries: a.canaries, exceptions: a.exceptions, pass: a.pass, file: a.file, hash: a.hash }, { what, mode, canaries, exceptions, pass, file: file && { ...file, size }, hash: k.hash });
    assert.equal(half.askHash(body), k.hash);
    // Content that was exchanged is refused, and doesn't stand in the way of the right one.
    assert.throws(() => a.take({ ...body, sealed: V.questions.find((x: any) => x.body !== body).body.sealed }), { code: 'form', status: 400 });
    const t = a.take(body);
    assert.deepEqual([Buffer.from(t.content).toString('hex'), t.last, a.words], [content, true, words]);
    const { result, code, rules, now, random, wire } = answer;
    assert.deepEqual(a.answer({ result, code, rules, now, random: given(random) }), wire);
    assert.equal(a.words, null);
    // Changed on the way, or for a key that isn't here.
    const o = JSON.parse(body.question);
    const other = (x: any) => half.openAsk({ ...body, question: JSON.stringify(x) }, keys);
    await assert.rejects(other({ ...o, c: `${o.c[0] === 'A' ? 'B' : 'A'}${o.c.slice(1)}` }), { code: 'form', status: 400 });
    await assert.rejects(other({ ...o, h: { ...o.h, key: '0'.repeat(64) } }), { code: 'key', status: 409 });
    await assert.rejects(other({ ...o, h: { ...o.h, v: 2 } }), { code: 'version', status: 400 });
  }
}
