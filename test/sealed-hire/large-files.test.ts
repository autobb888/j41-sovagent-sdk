/** The largest files of a hire: they go through in small pieces, and nothing larger does. Takes some seconds. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { HIRE_FILE_MAX, openFile, sealedFileSize, sealFile } from '../../src/sealed-hire/index';
import { refused } from './helper';

const PIECE = Buffer.alloc(65536, 'content');

test('100 MB are sealed and opened in less than 64 MB of memory', async () => {
  const used = () => { const m = process.memoryUsage(); return m.heapUsed + m.external; };
  const before = used();
  let most = 0;
  let seen = 0;
  const look = () => { if (++seen % 20 === 0) most = Math.max(most, used()); };
  const make = () => sealFile((function* () { for (let i = 0; i < HIRE_FILE_MAX / PIECE.length; i++) yield PIECE; })(), { name: 'large.bin' }, { random: (n) => new Uint8Array(n).fill(7) });

  // The bytes come out the same each time here, so they can be made once for the list and once more for whoever opens them.
  const first = make();
  const hash = createHash('sha256');
  let size = 0;
  for await (const p of first.sealed) { hash.update(p); size += p.length; look(); }
  const file = first.file();
  assert.deepEqual([file.size, size, file.hash], [HIRE_FILE_MAX, sealedFileSize(HIRE_FILE_MAX), hash.digest('hex')]);

  let came = 0;
  for await (const p of openFile(make().sealed, file)) { came += p.length; look(); }
  assert.equal(came, HIRE_FILE_MAX);
  assert.ok(most - before < 64 * 1024 * 1024, `${Math.round((most - before) / 1048576)} MB`);
});

test('one byte more isn\'t sealed', async () => {
  const f = sealFile((function* () { for (let i = 0; i < HIRE_FILE_MAX / PIECE.length; i++) yield PIECE; yield PIECE.subarray(0, 1); })(), { name: 'one more' });
  await assert.rejects((async () => { for await (const p of f.sealed) void p; })(), refused('HIRE_FILE_TOO_LARGE'));
  assert.throws(() => f.file(), refused('HIRE_FILE_NOT_DONE'));
});
