/** How a skill package is opened: by the examples in rules/odd/skills/, which every program is tested with, and by zips that are damaged at random. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { sha256 } from '@noble/hashes/sha256';
import { UNSEEN_FOR_TESTS } from './helpers/unseen.js';
import { worked } from './helpers/worked.js';
import { inflate } from '../src/sovskills/inflate.js';
import { LIMITS, REFUSALS, checkFileList, compareFiles, fileList, readPackage, scriptsFirst, type RefusalCode } from '../src/sovskills/index.js';

const ODD = path.join(__dirname, '..', 'rules', 'odd', 'skills');
const hashes = { sha256: (bytes: Uint8Array) => sha256(bytes) };
const odd = fs.readdirSync(ODD).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, name), 'utf8')) })).filter((o) => o.zip !== undefined);
const zipOf = (name: string) => new Uint8Array(Buffer.from(odd.find((o) => o.name === `${name}.json`).zip, 'base64'));
const bytes = (text: string) => new TextEncoder().encode(text);

for (const one of odd) {
  test(`rules/odd/skills/${one.name}: ${one.what}`, () => {
    const read = readPackage(new Uint8Array(Buffer.from(one.zip, 'base64')), one.format ? { format: one.format } : {});
    if (!read.ok) {
      assert.deepEqual({ refused: read.why, file: read.file, ...(read.line ? { line: read.line } : {}) }, one.read);
      assert.doesNotMatch(read.message, /\{\w+\}|undefined|null/);
      if (read.file) assert.ok(read.message.includes(read.file), read.message);
      return;
    }
    const list = fileList(read.files, hashes);
    assert.deepEqual({ folder: read.folder, files: list.files, filesSha256: list.sha256 }, one.read);
    for (const { path: name, bytes: content } of read.files) {
      const isPicture = /\.(png|jpe?g|gif|webp)$/i.test(name);
      assert.equal(read.texts.has(name), !isPicture, name);
      if (!isPicture) assert.equal(read.texts.get(name), new TextDecoder().decode(content), name);
    }
  });
}

test('there is an example for every refusal, and no refusal without its words', () => {
  const met = new Set(odd.filter((o) => o.read.refused).map((o) => o.read.refused));
  const ofLists: RefusalCode[] = ['BAD_LIST', 'NOT_ON_LIST', 'MISSING', 'CHANGED'];
  assert.deepEqual([...met, ...ofLists, 'TOO_LARGE'].sort(), Object.keys(REFUSALS).sort());
  assert.deepEqual([...new Set(odd.map((o) => Object.keys(o).join()))].sort(), ['name,what,format,zip,read', 'name,what,zip,read']);
});

test('a Buffer of Node gives the same as plain bytes', () => {
  const zip = zipOf('right-at-the-top');
  assert.deepEqual(readPackage(Buffer.concat([Buffer.from('xyz'), zip]).subarray(3)), readPackage(zip));
});

test('a package of more than 20 MB is refused before anything of it is read', () => {
  const read = readPackage(new Uint8Array(LIMITS.packedBytes + 1));
  assert.deepEqual(read, { ok: false, why: 'TOO_LARGE', file: null, message: 'The package has more than 20 MB.' });
  assert.equal((readPackage(new Uint8Array(LIMITS.packedBytes)) as { why: string }).why, 'NOT_A_ZIP');
});

/** A zip with one file, whose packed bytes and whose own word on its size are given. */
function oneFile(body: Uint8Array, says: number): Uint8Array {
  const [name, head, list, end] = [Buffer.from('SKILL.md'), Buffer.alloc(30), Buffer.alloc(46), Buffer.alloc(22)];
  head.writeUInt32LE(0x04034b50, 0); list.writeUInt32LE(0x02014b50, 0); end.writeUInt32LE(0x06054b50, 0);
  for (const [b, at] of [[head, 0], [list, 2]] as const) {
    b.writeUInt16LE(8, 8 + at); b.writeUInt32LE(body.length, 18 + at); b.writeUInt32LE(says, 22 + at); b.writeUInt16LE(name.length, 26 + at);
  }
  end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + body.length, 16);
  return new Uint8Array(Buffer.concat([head, name, body, list, name, end]));
}

test('a zip that grows to gigabytes is stopped by what comes out, whatever it says of itself', () => {
  // One bit for "258 times the last byte again" and one for "from 1 byte back": each byte of these gives 1032.
  const start = zlib.deflateRawSync(Buffer.alloc(3_000_000), { level: 9 });
  const middle = start.subarray(1000, 1100);
  assert.equal(new Set(middle).size, 1, 'the middle is one byte again and again');
  const body = Buffer.concat([start.subarray(0, 1100), Buffer.alloc(4_300_000, middle[0])]);
  for (const [says, why] of [[0xfffffffe, 'TOO_LARGE_OPEN'], [LIMITS.openBytes + 1, 'TOO_LARGE_OPEN'], [1000, 'WRONG_SIZE'], [0, 'WRONG_SIZE']] as const) {
    const [began, before] = [worked(), process.memoryUsage().arrayBuffers];
    const read = readPackage(oneFile(body, says));
    assert.equal(!read.ok && read.why, why, `it says ${says}`);
    assert.ok(process.memoryUsage().arrayBuffers - before < 2 * LIMITS.openBytes, 'memory');
    assert.ok(worked() - began < 5000, 'time');
  }
});

test('exactly 50 MB come out, and one byte more does not', () => {
  const text = Buffer.alloc(LIMITS.openBytes, 'a');
  const crcless = readPackage(oneFile(zlib.deflateRawSync(text), text.length));
  assert.equal(!crcless.ok && crcless.why, 'BROKEN', 'all of it came out, and only the check sum was wrong');
  const more = readPackage(oneFile(zlib.deflateRawSync(Buffer.concat([text, Buffer.from('a')])), text.length + 1));
  assert.equal(!more.ok && more.why, 'TOO_LARGE_OPEN');
});

test('the unpacker gives what zlib gives, and refuses what zlib refuses', () => {
  let seed = 7;
  const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const said = { ok: 0, refused: 0 };
  for (let round = 0; round < 6000; round++) {
    const plain = Buffer.from(Array.from({ length: random(3000) }, () => (random(4) ? 97 + random(6) : random(256))));
    const packed = Buffer.from(zlib.deflateRawSync(plain, { level: random(10), strategy: random(5), memLevel: 1 + random(9) }));
    const damaged = round % 2 === 1;
    if (damaged) for (let i = 0; i <= random(3); i++) packed[random(packed.length)] ^= 1 << random(8);
    const theirs = (() => {
      try {
        const { buffer, engine } = zlib.inflateRawSync(packed, { info: true } as object) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        return { bytes: buffer, used: engine.bytesWritten };
      } catch { return null; }
    })();
    const ours = inflate(packed, 100_000);
    if (!damaged) assert.ok(ours.ok && plain.equals(ours.bytes) && ours.used === packed.length, `round ${round}`);
    assert.equal(ours.ok ? 'OK' : ours.why, theirs === null ? 'BROKEN' : theirs.bytes.length > 100_000 ? 'MORE' : 'OK', `round ${round}`);
    if (ours.ok && theirs) assert.ok(theirs.bytes.equals(ours.bytes) && ours.used === theirs.used, `round ${round}`);
    said[ours.ok ? 'ok' : 'refused']++;
  }
  assert.ok(said.ok > 3000 && said.refused > 500, JSON.stringify(said));
});

/** A stream of bits as in RFC 1951: numbers from their lowest bit on, codes (in letters) from their first. */
function stream(...parts: Array<string | [value: number, bits: number]>): Uint8Array {
  const bits = parts.map((p) => (typeof p === 'string' ? p : Array.from({ length: p[1] }, (_, i) => (p[0] >> i) & 1).join(''))).join('');
  return Uint8Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) => parseInt([...bits.slice(i * 8, i * 8 + 8).padEnd(8, '0')].reverse().join(''), 2));
}
/** The last block, with codes of its own: the lengths of the codes are written with three bits each, for 0 to 4 and the runs 16, 17, 18. */
function ownCodes(lengths: Array<number | [run: number, more: number, bits: number]>, count: [number, number], data: string): Uint8Array {
  const three = (symbol: number) => [0, 1, 2, 3, 4, 16, 17, 18].indexOf(symbol).toString(2).padStart(3, '0');
  const used = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15].map((s) => [[0, 1, 2, 3, 4, 16, 17, 18].includes(s) ? 3 : 0, 3] as [number, number]);
  return stream([1, 1], [2, 2], [count[0] - 257, 5], [count[1] - 1, 5], [15, 4], ...used, ...lengths.flatMap((l) => (typeof l === 'number' ? [three(l)] : [three(l[0]), [l[1], l[2]] as [number, number]])), data);
}
const zeros = (n: number): Array<[number, number, number]> => (n > 138 ? [[18, 127, 7], ...zeros(n - 138)] : [[18, n - 11, 7]]);

test('the unpacker refuses every form that the standard forbids, as zlib does', () => {
  const fixed: Array<[number, number]> = [[1, 1], [1, 2]];
  const [a, end] = ['10010001', '0000000'];
  const cases: Array<[what: string, packed: Uint8Array, most: number, answer: string]> = [
    ['as it is', stream([1, 1], [0, 2], '00000', [2, 16], [0xfffd, 16], [97, 8], [98, 8]), 9, 'ab'],
    ['as it is, and one too many', stream([1, 1], [0, 2], '00000', [2, 16], [0xfffd, 16], [97, 8], [98, 8]), 1, 'MORE'],
    ['as it is, and longer than all that is left', stream([1, 1], [0, 2], '00000', [3, 16], [0xfffc, 16], [97, 8], [98, 8]), 9, 'BROKEN'],
    ['as it is, and its length is not said twice', stream([1, 1], [0, 2], '00000', [2, 16], [0xfffc, 16], [97, 8], [98, 8]), 9, 'BROKEN'],
    ['the codes that everybody has', stream(...fixed, a, '0000001', '00000', end), 9, 'aaaa'],
    ['a letter too many', stream(...fixed, a, a, end), 1, 'MORE'],
    ['a repeat too many', stream(...fixed, a, '0000001', '00000', end), 3, 'MORE'],
    ['a repeat from before the start', stream(...fixed, a, '0000001', '00001', end), 9, 'BROKEN'],
    ['a length that there is not', stream(...fixed, a, '11000110', '00000', end), 999, 'BROKEN'],
    ['a distance that there is not', stream(...fixed, a, '0000001', '11110', '0'.repeat(20), end), 9, 'BROKEN'],
    ['a kind of block that there is not', stream([1, 1], [3, 2], a, end), 9, 'BROKEN'],
    ['no end', stream(...fixed, a).subarray(0, 1), 9, 'BROKEN'],
    ['own codes', ownCodes([1, ...zeros(255), 1, 1], [257, 1], '01'), 9, '\0'],
    ['own codes, and only one', ownCodes([...zeros(256), 1, 0], [257, 1], '0'), 9, ''],
    ['287 lengths', ownCodes([1, ...zeros(255), 1, ...zeros(30), 1], [287, 1], '01'), 9, 'BROKEN'],
    ['31 distances', ownCodes([1, ...zeros(255), 1, 1, ...zeros(30)], [257, 31], '01'), 9, 'BROKEN'],
    ['the length before the first one', ownCodes([[16, 0, 2], ...zeros(253), 1, 1], [257, 1], '01'), 9, 'BROKEN'],
    ['more lengths than were said', ownCodes([1, ...zeros(255), 1, [18, 0, 7]], [257, 1], '01'), 9, 'BROKEN'],
    ['no code for the end', ownCodes([1, 1, ...zeros(255), 1], [257, 1], '01'), 1, 'BROKEN'],
    ['more codes than fit', ownCodes([1, 1, ...zeros(254), 1, 1], [257, 1], '01'), 9, 'BROKEN'],
    ['fewer codes than fit', ownCodes([2, ...zeros(255), 2, 1], [257, 1], '0001'), 9, 'BROKEN'],
    ['one distance, with a code too long', ownCodes([1, ...zeros(255), 1, 2], [257, 1], '01'), 9, 'BROKEN'],
  ];
  for (const [what, packed, most, answer] of cases) {
    const ours = inflate(packed, most);
    assert.equal(ours.ok ? Buffer.from(ours.bytes).toString() : ours.why, answer, what);
    if (ours.ok) assert.equal(ours.used, packed.length, what);
    if (answer === 'BROKEN') assert.throws(() => zlib.inflateRawSync(packed), what);
    else if (answer !== 'MORE') assert.equal(zlib.inflateRawSync(packed).toString(), answer, what);
  }
});

test('every bit of the build of a zip counts: once changed, the zip is refused, unless it says nothing of the files', () => {
  const read = (zip: Buffer) => {
    const found = readPackage(new Uint8Array(zip));
    return found.ok ? JSON.stringify([found.folder, found.files.map((f) => [f.path, Buffer.from(f.bytes).toString('latin1')])]) : null;
  };
  for (const name of ['right-with-a-comment', 'right-sizes-after-the-file', 'right-in-one-folder']) {
    const good = Buffer.from(zipOf(name));
    const before = read(good);
    // Versions, times, attributes, the comment, and what a field beside the name holds. A packed file may have bits to spare at its end.
    const free = new Set<number>();
    const isFree = (from: number, length: number) => { for (let i = 0; i < length; i++) free.add(from + i); };
    const end = good.lastIndexOf('PK\x05\x06');
    isFree(end + 22, good.length - end - 22);
    for (let i = 0, at = good.readUInt32LE(end + 16); i < good.readUInt16LE(end + 10); i++) {
      const [body, inName, beside, from] = [good.readUInt32LE(at + 20), good.readUInt16LE(at + 28), good.readUInt16LE(at + 30), good.readUInt32LE(at + 42)];
      const besideTheFile = good.readUInt16LE(from + 28);
      for (const [start, length] of [[at + 4, 4], [at + 12, 4], [at + 36, 6], [from + 4, 2], [from + 10, 4], [from + 30 + inName + besideTheFile, body]]) isFree(start, length);
      for (const [start, length] of [[at + 46 + inName, beside], [from + 30 + inName, besideTheFile]]) if (length > 0) { isFree(start, 2); isFree(start + 4, length - 4); }
      at += 46 + inName + beside + good.readUInt16LE(at + 32);
    }
    const passed: string[] = [];
    for (let at = 0; at < good.length; at++) {
      for (let bit = 0; bit < 8; bit++) {
        const zip = Buffer.from(good);
        zip[at] ^= 1 << bit;
        const after = read(zip);
        if (after !== null && !(free.has(at) && after === before)) passed.push(`${at}.${bit}`);
      }
    }
    assert.deepEqual(passed, [], name);
    assert.ok(good.length - free.size > 100, name);
  }
});

test('a name can hold no character that data for sale refuses as hidden', () => {
  for (const char of UNSEEN_FOR_TESTS) {
    const read = readPackage(rename(zipOf('right-at-the-top'), 'scripts/get.py', `scripts/${char}`));
    assert.ok(!read.ok && ['HIDDEN_IN_NAME', 'BAD_NAME'].includes(read.why), `U+${char.codePointAt(0)!.toString(16)}`);
  }
});

/** The same zip with another name of the same length in bytes, padded with letters. */
function rename(zip: Uint8Array, from: string, to: string): Uint8Array {
  const [out, old] = [Buffer.from(zip), Buffer.from(from)];
  const name = Buffer.concat([Buffer.from(to), Buffer.alloc(old.length - Buffer.byteLength(to), 'x')]);
  for (let at = out.indexOf(old); at !== -1; at = out.indexOf(old, at + 1)) if (out.readUInt16LE(at - 4) === old.length || out.readUInt16LE(at - 18) === old.length) name.copy(out, at);
  return new Uint8Array(out);
}

// ── the list of the files ───────────────────────────────────────────────────

test('the file list has one written form, and a list in any other is refused', (t) => {
  const read = readPackage(zipOf('right-in-one-folder'));
  assert.ok(read.ok);
  const list = fileList(read.files, hashes);
  assert.match(list.text, /^\{"v":1,"files":\[\{"path":"SKILL\.md","size":\d+,"sha256":"[0-9a-f]{64}"\},\{"path":"scripts\/get\.py",/);
  assert.deepEqual(fileList([...read.files].reverse(), hashes), list, 'the order in which files are given changes nothing');
  assert.deepEqual(checkFileList(bytes(list.text), hashes), { ok: true, files: list.files, sha256: list.sha256 });

  const change = (f: (o: any) => void) => { const o = JSON.parse(list.text); f(o); return JSON.stringify(o); };
  const others: Record<string, string | Uint8Array> = {
    'not JSON': 'x', 'null': 'null', 'a blank more': list.text.replace(',', ', '), 'a line end': `${list.text}\n`, 'a mark for the order of bytes': `\ufeff${list.text}`, 'not UTF-8': Uint8Array.of(0x22, 0xff, 0x22),
    'another version': change((o) => { o.v = 2; }), 'one more field': change((o) => { o.files[0].kind = 'script'; }), 'another order': change((o) => { o.files.reverse(); }), 'one more field on top': change((o) => { o.by = 'x'; }),
    'no file': change((o) => { o.files = []; }), 'a file twice': change((o) => { o.files[1] = o.files[0]; }), 'a size below zero': change((o) => { o.files[0].size = -1; }), 'a size that is a text': change((o) => { o.files[0].size = '5'; }),
    'a hash in capitals': change((o) => { o.files[0].sha256 = o.files[0].sha256.toUpperCase().replace(/^./, 'A'); }), 'a path out of the folder': change((o) => { o.files[0].path = '../a'; }), 'a hidden character': change((o) => { o.files[0].path = 'a\u200b'; }),
    'two names that are one': change((o) => { o.files = [{ ...o.files[0], path: 'A' }, { ...o.files[0], path: 'a' }]; }), 'more than 50 MB': change((o) => { o.files[0].size = LIMITS.openBytes; }),
    'a name twice': list.text.replace('"v":1', '"v":1,"v":1'), 'too many': change((o) => { o.files = Array.from({ length: 501 }, (_, i) => ({ ...o.files[0], size: 1, path: String(i).padStart(3, '0') })); }), 'far too long': `"${'a'.repeat(300_000)}"`,
  };
  for (const [name, text] of Object.entries(others)) {
    const checked = checkFileList(typeof text === 'string' ? bytes(text) : text, hashes);
    assert.deepEqual(checked, { ok: false, why: 'BAD_LIST', file: null, message: "The list of the files isn't in its one written form." }, name);
  }
  const decode = t.mock.method(TextDecoder.prototype, 'decode');
  assert.equal(checkFileList(new Uint8Array(1_000_000), hashes).ok, false);
  assert.equal(decode.mock.callCount(), 0, 'one that is far too long is not even read');
});

test('a file that is not on the list, one that is missing and one that is another are each named', () => {
  const read = readPackage(zipOf('right-at-the-top'));
  assert.ok(read.ok);
  const { files } = fileList(read.files, hashes);
  assert.deepEqual(compareFiles(files, files), []);
  assert.deepEqual(compareFiles(files, [{ ...files[0], size: 1 }, ...files.slice(1)]).map((r) => [r.why, r.file]), [['CHANGED', 'SKILL.md']], 'the size counts too');
  const sellers = [{ ...files[0], sha256: 'ab'.repeat(32) }, files[1], { path: 'docs/more.md', size: 1, sha256: 'cd'.repeat(32) }];
  assert.deepEqual(compareFiles(files, sellers).map(({ why, file, message }) => [why, file, message]), [
    ['CHANGED', 'SKILL.md', "SKILL.md isn't the file that is on the seller's list."],
    ['MISSING', 'docs/more.md', "docs/more.md is on the seller's list and not in the package."],
    ['NOT_ON_LIST', 'scripts/get.py', "scripts/get.py isn't on the seller's list."],
  ]);
});

test('scripts stand first, known by their ending or their folder', () => {
  const at = (path: string) => ({ path, size: 1, sha256: '' });
  const shown = scriptsFirst(['SKILL.md', 'a.txt', 'bin/get', 'docs/x.PY', 'run.sh', 'scripts/data.json', 'scripts/z'].map(at)).map((f) => f.path);
  assert.deepEqual(shown, ['bin/get', 'docs/x.PY', 'run.sh', 'scripts/data.json', 'scripts/z', 'SKILL.md', 'a.txt']);
});

// ── damage at random ────────────────────────────────────────────────────────

test('damaged at random, a good package is read or refused: it never throws, hangs or takes more memory than it may', () => {
  const seconds = Number(process.env.J41_DAMAGE_SECONDS ?? 5);
  let seed = 20261226;
  const random = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const good = odd.filter((o) => !o.read.refused).map((o) => Buffer.from(o.zip, 'base64'));
  const ODD_NUMBERS = [0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xfffe, 0xffff, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];
  const seen = new Map<string, number>();
  const [until, before] = [Date.now() + seconds * 1000, process.memoryUsage().arrayBuffers];
  let [slowest, rounds] = [0, 0];
  for (; Date.now() < until; rounds++) {
    let zip = Buffer.from(good[random(good.length)]);
    for (let i = random(4); i >= 0; i--) {
      const at = random(zip.length);
      const how = random(6);
      if (how === 0) zip[at] ^= 1 << random(8);
      else if (how === 1) zip[at] = random(256);
      else if (how === 2 && at + 4 <= zip.length) zip.writeUInt32LE(ODD_NUMBERS[random(ODD_NUMBERS.length)], at);
      else if (how === 3 && at + 2 <= zip.length) zip.writeUInt16LE(ODD_NUMBERS[random(9)], at);
      else if (how === 4) zip = Buffer.concat([zip.subarray(0, at), zip.subarray(Math.min(zip.length, at + random(40)))]);
      else { const from = random(zip.length); zip = Buffer.concat([zip.subarray(0, at), zip.subarray(from, from + random(200)), zip.subarray(at)]); }
      if (zip.length === 0) break;
    }
    const began = worked();
    const read = readPackage(new Uint8Array(zip));
    slowest = Math.max(slowest, worked() - began);
    const said = read.ok ? 'read' : read.why;
    seen.set(said, (seen.get(said) ?? 0) + 1);
    if (read.ok) for (const { path: name } of read.files) assert.doesNotMatch(name, /(^|[/\\])\.\.([/\\]|$)|^[/\\]|\\/);
  }
  if (seconds > 5) console.log(rounds, 'rounds, slowest', Math.round(slowest), 'ms', Object.fromEntries([...seen].sort((a, b) => b[1] - a[1])));
  assert.ok(rounds > 1000 && slowest < 2000, `${rounds} rounds, slowest ${slowest} ms`);
  assert.ok(process.memoryUsage().arrayBuffers - before < 4 * LIMITS.openBytes, 'memory');
  assert.ok(seen.size >= 8 && seen.has('read'), JSON.stringify([...seen]));
});
