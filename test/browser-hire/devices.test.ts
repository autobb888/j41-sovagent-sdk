/** One hire in 40 browsers, one after the other. Apart from hire.test.ts, because it takes long. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { all, open, running, words } from './hires';

test('40 browsers in one hire: each opens it, writes in it, and the seller hears all of them', async () => {
  const { m } = await running();
  for (let i = 0; i < 40; i++) {
    const b = await open(m);
    await b.look(m.job(), m.keys);
    assert.equal((await all(m, b)).length, i * 2);
    await b.say({ kind: 'chat', text: `browser ${i}` });
    assert.deepEqual(await b.flush(m.post), { code: null, refused: [] });
    assert.deepEqual((await m.hears()).map((x) => [x.text, x.missing, x.broken, x.oldCopy]), [[`browser ${i}`, 0, false, false]]);
    await m.says('chat', `answer ${i}`);
  }
  const last = await open(m);
  await last.look(m.job(), m.keys);
  const items = await all(m, last);
  assert.deepEqual(words(items), Array.from({ length: 40 }, (_, i) => [`buyer: browser ${i}`, `seller: answer ${i}`]).flat());
  assert.ok(items.every((i: any) => i.code === null));
});
