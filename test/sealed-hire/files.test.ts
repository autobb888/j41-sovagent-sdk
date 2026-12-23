/** Files of a sealed hire: sealed and opened piece by piece, and the list that names them. The large ones: large-files.test.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { ed25519 } from '@noble/curves/ed25519';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { HIRE_FILE_MAX, HireFrames, jobKeys, openFile, openFileInto, openFrameWithKey, sealedFileSize, sealFile, type FrameStore, type HireFile } from '../../src/sealed-hire/index';
import { readManifest, writeManifest } from '../../src/sealed-hire/manifest';
import { changed, fixedRandom, h64, refused } from './helper';

const CHUNK = 65536;
const bytes = (n: number) => Buffer.alloc(n, 'content of a file that nobody should read. ');
async function collect(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const out = [];
  for await (const piece of source) out.push(Buffer.from(piece));
  return Buffer.concat(out);
}
async function sealed(content: Uint8Array, name = 'notes.txt') {
  const f = sealFile([content], { name, type: 'text/plain' });
  const data = await collect(f.sealed);
  return { data, file: f.file() };
}
const hashOf = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** Bytes in pieces of a size that fits nothing. */
function* pieces(b: Uint8Array, n = 10007) {
  for (let at = 0; at < b.length; at += n) yield b.subarray(at, at + n);
}

test('a file comes out as it went in, at every size where something changes', async () => {
  for (const n of [0, 1, 1023, 1024, 1025, 5000, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK, 1048576, 1048577]) {
    const content = bytes(n);
    const f = sealFile(Readable.from(pieces(content)), { name: 'Größe €.txt', type: 'text/plain; charset=utf-8' });
    const data = await collect(f.sealed);
    const file = f.file();
    assert.deepEqual([file.size, file.name, file.type], [n, 'Größe €.txt', 'text/plain; charset=utf-8']);
    assert.equal(file.hash, createHash('sha256').update(data).digest('hex'));
    assert.match(file.stored, /^[0-9a-f]{32}$/);
    assert.equal(data.length, sealedFileSize(n), String(n));
    assert.ok(n < 8 || !data.includes(content.subarray(0, 8)));
    assert.ok((await collect(openFile(pieces(data, 7001), file))).equals(content), String(n));
  }
});

test('from outside only a step of its size is seen', () => {
  const steps = [[0, 1024], [1024, 1024], [1025, 2048], [3000, 4096], [600000, 1048576], [1048577, 2097152], [2097153, 3145728], [HIRE_FILE_MAX, HIRE_FILE_MAX]];
  for (const [n, filled] of steps) assert.equal(sealedFileSize(n), 24 + filled + 16 * Math.ceil(filled / CHUNK), String(n));
  assert.throws(() => sealedFileSize(HIRE_FILE_MAX + 1), refused('HIRE_FILE_TOO_LARGE'));
  assert.throws(() => sealedFileSize(-1), refused('HIRE_VALUE', 'size'));
});

test('each file has its own key and name, also when it is the same file', async () => {
  const [a, b] = [await sealed(bytes(100)), await sealed(bytes(100))];
  assert.notEqual(a.file.key, b.file.key);
  assert.notEqual(a.file.stored, b.file.stored);
  await assert.rejects(collect(openFile([b.data], { ...b.file, key: a.file.key })), refused('HIRE_FILE_CHANGED'));
});

/** Reads as far as it goes, and says how much came out before the refusal. */
async function until(source: Iterable<Uint8Array>, file: HireFile, code: string): Promise<number> {
  let n = 0;
  await assert.rejects((async () => { for await (const p of openFile(source, file)) n += p.length; })(), refused(code));
  return n;
}

test('a missing end is noticed, wherever the cut is', async () => {
  const content = bytes(3 * CHUNK - 100);
  const { data, file } = await sealed(content);
  const piece = CHUNK + 16;
  for (const cut of [0, 10, 24, 25, 24 + piece, 24 + 2 * piece, data.length - piece, data.length - 16, data.length - 1]) {
    const n = await until([data.subarray(0, cut)], file, 'HIRE_FILE_INCOMPLETE');
    assert.ok(n < content.length, 'never all of it');
  }
  // Cut where a piece ends, and called shorter: the last piece isn't sealed as a last one.
  const two = await sealed(bytes(2 * CHUNK));
  const short = two.data.subarray(0, 24 + piece);
  await until([short], { ...two.file, size: CHUNK, hash: createHash('sha256').update(short).digest('hex') }, 'HIRE_FILE_CHANGED');
});

test('changed, swapped, repeated or added bytes are noticed', async () => {
  const { data, file } = await sealed(bytes(4 * CHUNK));
  const piece = CHUNK + 16;
  const part = (i: number) => data.subarray(24 + i * piece, 24 + (i + 1) * piece);
  const flipped = (at: number) => { const d = Buffer.from(data); d[at] ^= 1; return d; };
  const wrong = [flipped(0), flipped(4), flipped(10), flipped(30), flipped(data.length - 1), Buffer.concat([data, Buffer.alloc(1)]),
    Buffer.concat([data.subarray(0, 24), part(1), part(0), part(2), part(3)]), Buffer.concat([data.subarray(0, 24), part(0), part(0), part(2), part(3)])];
  for (const w of wrong) {
    await until([w], file, 'HIRE_FILE_CHANGED');
    // And not only because of the hash.
    await until([w], { ...file, hash: hashOf(w) }, 'HIRE_FILE_CHANGED');
  }
});

/** What somebody can make who has a file's key, as SovGuard does, but doesn't have the other side's signature. */
function sealAnew(data: Buffer, file: HireFile, content: Buffer, fill = 0): Buffer {
  const total = data.length - 24 - 16 * Math.ceil((data.length - 24) / (CHUNK + 16));
  const filled = Buffer.concat([content, Buffer.alloc(total - content.length, fill)]);
  const out = [data.subarray(0, 24)];
  for (let i = 0; i * CHUNK < filled.length; i++) {
    const nonce = Buffer.concat([data.subarray(5, 24), Buffer.from([0, 0, 0, i, (i + 1) * CHUNK >= filled.length ? 1 : 0])]);
    out.push(Buffer.from(xchacha20poly1305(Buffer.from(file.key, 'base64url'), nonce, Buffer.from('j41/v2/file')).encrypt(filled.subarray(i * CHUNK, (i + 1) * CHUNK))));
  }
  return Buffer.concat(out);
}

test('a file sealed again with the right key and other content is refused, and its end never comes out', async () => {
  for (const n of [100, CHUNK, 3 * CHUNK]) {
    const { data, file } = await sealed(bytes(n));
    const other = Buffer.alloc(n, 'something else');
    const swapped = sealAnew(data, file, other);
    assert.ok(sealAnew(data, file, bytes(n)).equals(data), 'made in the same way');
    assert.ok((await collect(openFile([swapped], { ...file, hash: hashOf(swapped) }))).equals(other), 'and only the hash tells');
    const came = await until([swapped], file, 'HIRE_FILE_CHANGED');
    assert.ok(came < n);
    if (n <= CHUNK) assert.equal(came, 0);
  }
});

test('a file that is longer than it says, or filled up with something, is refused', async () => {
  const { data, file } = await sealed(bytes(900));
  await until([data], { ...file, size: 899 }, 'HIRE_FILE_CHANGED');
  await until([data], { ...file, size: 1025 }, 'HIRE_FILE_INCOMPLETE');
  const hidden = sealAnew(data, file, bytes(900), 7);
  await until([hidden], { ...file, hash: hashOf(hidden) }, 'HIRE_FILE_CHANGED');
});

test('what isn\'t bytes, or is asked for before its end', async () => {
  const f = sealFile([bytes(10)], { name: 'a' });
  assert.throws(() => f.file(), refused('HIRE_FILE_NOT_DONE'));
  await collect(f.sealed);
  assert.equal(f.file().type, 'application/octet-stream');
  await assert.rejects(collect(sealFile(['text' as any], { name: 'a' }).sealed), refused('HIRE_VALUE', 'source'));
  await assert.rejects(collect(openFile(['text' as any], f.file())), refused('HIRE_VALUE', 'source'));
  const broken = sealFile((async function* () { yield bytes(10); throw new Error('disk gone'); })(), { name: 'a' });
  await assert.rejects(collect(broken.sealed), /disk gone/);
  assert.throws(() => broken.file(), refused('HIRE_FILE_NOT_DONE'));
  for (const part of [{ key: 'x' }, { size: -1 }, { size: 1.5 }, { size: HIRE_FILE_MAX + 1 }, { hash: 'x' }]) await assert.rejects(collect(openFile([], { ...f.file(), ...part })), refused('HIRE_VALUE', 'file'));
});

test('one key is for one content: what was sealed can\'t be sealed again under it', async () => {
  let reads = 0;
  const f = sealFile({ [Symbol.iterator]: () => [bytes(10 + reads++)][Symbol.iterator]() }, { name: 'a' });
  await collect(f.sealed);
  const { hash } = f.file();
  assert.equal((await collect(f.sealed)).length, 0);
  assert.equal(reads, 1);
  assert.equal(f.file().hash, hash);
});

/** A temporary place that writes down what is done with it. */
function place(fails?: 'write' | 'finish' | 'discard') {
  const did: string[] = [];
  const parts: Buffer[] = [];
  const step = async (name: string) => { await new Promise((r) => setImmediate(r)); did.push(name); if (name === fails) throw new Error(`${name} failed`); };
  return {
    did, content: () => Buffer.concat(parts),
    write: async (piece: Uint8Array) => { parts.push(Buffer.from(piece)); await step('write'); },
    finish: async () => { await step('finish'); return 'the file' as const; },
    discard: () => step('discard'),
  };
}

test('a file is handed over only once its end was checked, and else what was written is thrown away', async () => {
  const content = bytes(3 * CHUNK);
  const { data, file } = await sealed(content);
  const good = place();
  assert.equal(await openFileInto(pieces(data), file, good), 'the file');
  assert.deepEqual(good.did, ['write', 'write', 'write', 'finish']);
  assert.ok(good.content().equals(content));
  // Everything can be opened, and only the hash at the end tells that it isn't what was sent.
  const swapped = sealAnew(data, file, Buffer.alloc(3 * CHUNK, 'something else'));
  for (const [source, code] of [[swapped, 'HIRE_FILE_CHANGED'], [data.subarray(0, data.length - 1), 'HIRE_FILE_INCOMPLETE']] as const) {
    const bad = place();
    await assert.rejects(openFileInto(pieces(source), file, bad), refused(code));
    assert.deepEqual(bad.did, ['write', 'write', 'discard']);
  }
  const empty = await sealed(bytes(0));
  const none = place();
  await openFileInto([empty.data], empty.file, none);
  assert.deepEqual(none.did, ['finish']);
});

test('a place that can\'t be written to is thrown away too, and the first error is the one that is said', async () => {
  const { data, file } = await sealed(bytes(100));
  for (const fails of ['write', 'finish'] as const) {
    const bad = place(fails);
    await assert.rejects(openFileInto([data], file, bad), new RegExp(`${fails} failed`));
    assert.equal(bad.did.at(-1), 'discard');
  }
  const stuck = place('discard');
  await assert.rejects(openFileInto([data.subarray(1)], file, stuck), refused('HIRE_FILE_CHANGED'));
  const source = { read: false, *[Symbol.iterator]() { this.read = true; yield data; } };
  for (const wrong of [undefined, {}, { ...place(), finish: undefined }, { ...place(), discard: undefined }]) await assert.rejects(openFileInto(source, file, wrong as any), refused('HIRE_VALUE', 'place'));
  assert.equal(source.read, false);
});

const REF = h64('ab');
const KEYS = jobKeys(fixedRandom('kHire')(32), fixedRandom('s')(32), REF);
const SIGN = { buyer: fixedRandom('sign-buyer')(32), seller: fixedRandom('sign-seller')(32) };
const pub = (k: Uint8Array) => Buffer.from(ed25519.getPublicKey(k)).toString('base64url');
function memory(): FrameStore {
  let saved: any = null;
  return { async update(change) { const { state, result } = change(saved); saved = state; return result; } };
}
const pair = () => ({
  buyer: new HireFrames({ keys: KEYS, role: 'buyer', signSecret: SIGN.buyer, otherSigKey: pub(SIGN.seller), store: memory(), now: () => 1 }),
  seller: new HireFrames({ keys: KEYS, role: 'seller', signSecret: SIGN.seller, otherSigKey: pub(SIGN.buyer), store: memory(), now: () => 1 }),
});

test('a delivery with files, from the seller\'s disk to the buyer\'s', async () => {
  const { buyer, seller } = pair();
  const [a, b] = [await sealed(bytes(3000), 'Bericht.pdf'), await sealed(bytes(70000), 'data.csv')];
  const list = await seller.sealManifest([a.file, b.file]);
  assert.ok(!list.frame.includes('Bericht') && !list.frame.includes(a.file.key));
  const message = await seller.seal('delivery', 'Two files', { manifest: list.hash });
  const got = await buyer.open(list.frame);
  assert.deepEqual([got.kind, got.text, got.files], ['file', '', [a.file, b.file]]);
  assert.equal((await buyer.open(message.frame)).about?.manifest, got.hash);
  assert.ok((await collect(openFile([b.data], got.files![1]))).equals(bytes(70000)));
  // Its key would open all the files, so it isn't given away, nor is the list shown.
  assert.throws(() => buyer.frameKey(list.frame), refused('HIRE_FRAME_KIND'));
  assert.throws(() => buyer.show(list.frame), refused('HIRE_FRAME_KIND'));
  // Uploads go the other way, and openManifest takes nothing else.
  const up = await buyer.sealManifest([a.file]);
  assert.deepEqual((await seller.openManifest(up.frame)).files, [a.file]);
  await assert.rejects(seller.openManifest((await buyer.seal('chat', 'x')).frame), refused('HIRE_FRAME_KIND'));
});

test('a file\'s key opens that file, and no message or other file', async () => {
  const { seller } = pair();
  const [a, b] = [await sealed(bytes(10)), await sealed(bytes(10))];
  await assert.rejects(collect(openFile([b.data], a.file)), refused('HIRE_FILE_CHANGED'));
  const { frame } = await seller.sealManifest([a.file, b.file]);
  assert.throws(() => openFrameWithKey(frame, Uint8Array.from(Buffer.from(a.file.key, 'base64url')), pub(SIGN.seller)), refused('HIRE_FRAME_NOT_OPENED'));
});

test('what a list of files may hold', async () => {
  const { seller } = pair();
  const file = (part: object = {}, i = 0): HireFile => ({ stored: i.toString(16).padStart(32, '0'), key: Buffer.alloc(32, 1).toString('base64url'), size: 1, hash: h64('1'), name: 'x.txt', type: 'text/plain', ...part });
  await seller.sealManifest(Array.from({ length: 50 }, (_, i) => file({ name: `${'Bericht über das dritte Quartal'.repeat(2)} ${i}.pdf`, type: 'application/pdf' }, i)));
  await assert.rejects(seller.sealManifest(Array.from({ length: 51 }, (_, i) => file({}, i))), refused('HIRE_FILES_TOO_MANY'));
  await assert.rejects(seller.sealManifest(Array.from({ length: 50 }, (_, i) => file({ name: 'x'.repeat(255) }, i))), refused('HIRE_FILES_TOO_MANY'));
  const wrong = [[], [file(), file()], [file({ name: '' })], [file({ name: '../../.ssh/config' })], [file({ name: 'a\\b' })], [file({ name: '..' })], [file({ name: 'a\nb' })], [file({ name: '€'.repeat(86) })],
    [file({ name: '\ud800' })], [file({ name: 'bill\u202efdp.exe' })], [file({ name: 'a\u2066b' })], [file({ type: '' })], [file({ type: 'é' })], [file({ stored: '../x' })], [file({ key: 'x' })], [file({ size: HIRE_FILE_MAX + 1 })], [file({ hash: changed(h64('1')).toUpperCase() })], [null], null];
  for (const w of wrong) await assert.rejects(seller.sealManifest(w as any), refused('HIRE_VALUE', 'files'), JSON.stringify(w));
  assert.throws(() => sealFile([], { name: '../x' }), refused('HIRE_VALUE', 'name'));
  assert.throws(() => sealFile([], { name: 'x', type: 'é' }), refused('HIRE_VALUE', 'type'));
});

test('a list that the other side made in another way is refused', async () => {
  const { file } = await sealed(bytes(10));
  const text = writeManifest([file]);
  assert.deepEqual(readManifest(text), [file]);
  const f = JSON.parse(text).files[0];
  for (const w of [text.slice(1), ` ${text}`, '{}', '{"files":[]}', JSON.stringify({ files: [{ ...f, more: 1 }] }), JSON.stringify({ files: [f], more: 1 }), JSON.stringify({ files: [{ ...f, name: '../x' }] }),
    JSON.stringify({ files: Array.from({ length: 51 }, (_, i) => ({ ...f, stored: i.toString(16).padStart(32, '0') })) })]) {
    assert.throws(() => readManifest(w), refused('HIRE_FILES_FORM', undefined, [f.key, f.name]), w.slice(0, 60));
  }
});
