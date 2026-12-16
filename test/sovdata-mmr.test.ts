/**
 * One root over an edition's rows, and one proof for some of them. The root is compared with the Verus primitives and
 * with two roots that a Verus node gave: test/fixtures/sovdata-row-root.json holds the request and the node's answers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { blake2b } from '@noble/hashes/blake2b';
import {
  MAX_ROOT_ROWS,
  SealError,
  buildTree,
  concat,
  decodeProof,
  encodeProof,
  fromHex,
  hashPair,
  layerSizes,
  proveRows,
  rootFromRows,
  rowLeaf,
  toHex,
  treeRoot,
  type Hashes,
  type RowProof,
} from '../src/sovdata/index';

const { MMRNode, MMRProof, MerkleMountainRange, MerkleMountainView } = require('verus-typescript-primitives/dist/pbaas/MMR');

const utf8 = (s: string) => new TextEncoder().encode(s);
const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const H: Hashes = { sha256, blake2b: (b) => blake2b(b, { dkLen: 32, personalization: 'VerusDefaultHash' }) };

/** The same numbers on every run: a failure can be looked at again. */
let seed = 20261216;
const below = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const hash = (text: string) => sha256(utf8(text));
const leavesOf = (n: number) => Array.from({ length: n }, (_, i) => hash(`leaf ${i}`));
/** Each row is in with a chance of one in `oneIn`, and one is always in. */
const someRows = (n: number, oneIn: number) => {
  const sure = below(n);
  return Array.from({ length: n }, (_, i) => i).filter((i) => i === sure || below(oneIn) === 0);
};

/** A tree, with what a seller reads from it. */
function treeOf(leaves: Uint8Array[]) {
  const n = leaves.length;
  const tree = buildTree(concat(...leaves), H);
  const sizes = layerSizes(n);
  const node = (layer: number, i: number) => {
    assert.ok(layer < sizes.length && i >= 0 && i < sizes[layer], `there is no node ${layer}:${i}`);
    const at = (sizes.slice(0, layer).reduce((a, b) => a + b, 0) + i) * 32;
    return tree.slice(at, at + 32);
  };
  const prove = (rows: number[]) => proveRows(node, n, rows, H);
  return { n, tree, node, prove, leaves, root: treeRoot(tree, n, H), of: (rows: number[]) => rows.map((i) => leaves[i]) };
}

/** The same leaves in the primitives. */
function verusTree(leaves: Uint8Array[]) {
  const range = new MerkleMountainRange();
  for (const leaf of leaves) range.add(new MMRNode(Buffer.from(leaf)));
  const view = new MerkleMountainView(range);
  return { range, view, root: toHex(view.getRoot()) };
}

const isRoot = (root: Uint8Array, got: Uint8Array | null) => got !== null && toHex(got) === toHex(root);

test('a leaf is the sha256 of the line and its salt, and a pair is hashed as Verus hashes it', () => {
  const line = utf8('{"id":1,"kind":"fuji"}');
  const salt = hash('salt');
  assert.equal(toHex(rowLeaf(line, salt, H)), createHash('sha256').update(line).update(salt).digest('hex'));
  // A shorter or longer salt could hand bytes over to the line, or take some from it.
  for (const bad of [salt.subarray(1), concat(salt, salt), new Uint8Array(0), Array.from(salt) as any, 'x'.repeat(32) as any]) {
    assert.throws(() => rowLeaf(line, bad, H), TypeError);
  }
  // Text would become a line of zeros, and every row would have the same leaf.
  for (const bad of ['{"id":1}', Array.from(line), undefined, null]) assert.throws(() => rowLeaf(bad as Uint8Array, salt, H), TypeError);
  const long = new Uint8Array(262144);
  const leaf = toHex(rowLeaf(long, salt, H));
  for (const at of [100, 70000, 262143]) assert.notEqual(toHex(rowLeaf(long.with(at, 1), salt, H)), leaf, `byte ${at} counts`);
  const [l, r] = [hash('l'), hash('r')];
  const verus = new MMRNode(Buffer.from(l)).createParentNode(new MMRNode(Buffer.from(r))).hash;
  assert.equal(toHex(hashPair(l, r, H)), toHex(verus));
  assert.notEqual(toHex(hashPair(r, l, H)), toHex(verus));
});

test('layers halve, and a row left over stays behind', () => {
  assert.deepEqual(layerSizes(1), [1]);
  assert.deepEqual(layerSizes(7), [7, 3, 1]);
  assert.deepEqual(layerSizes(8), [8, 4, 2, 1]);
  assert.deepEqual(layerSizes(2000000), [
    2000000, 1000000, 500000, 250000, 125000, 62500, 31250, 15625, 7812, 3906, 1953, 976, 488, 244, 122, 61, 30, 15, 7, 3, 1,
  ]);
  for (const n of [0, -1, 1.5, NaN, Infinity, MAX_ROOT_ROWS + 1, 2 ** 32, '7' as any, undefined as any]) {
    assert.throws(() => layerSizes(n), TypeError, String(n));
  }
});

test("the root is the primitives' root, and the tree holds every node of theirs", () => {
  const sizes = Array.from({ length: 70 }, (_, i) => i + 1);
  sizes.push(127, 128, 129, 255, 256, 257, 1023, 1024, 1025, 4095, 4096, 4097, 6001);
  for (const n of sizes) {
    const ours = treeOf(leavesOf(n));
    const verus = verusTree(ours.leaves);
    assert.equal(toHex(ours.root), verus.root, `${n} rows`);
    assert.deepEqual(layerSizes(n), verus.view.sizes);
    const nodes = layerSizes(n).flatMap((size, layer) => Array.from({ length: size }, (_, i) => verus.range.getNode(layer, i).hash));
    assert.ok(Buffer.concat(nodes).equals(ours.tree), `the tree of ${n} rows`);
  }
});

test('the roots a Verus node gave for 7 rows and for 15', () => {
  const { answers } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sovdata-row-root.json'), 'utf8'));
  assert.deepEqual(answers.map((a: any) => a.rows.length), [7, 15]);
  for (const { rows, root } of answers) {
    const leaves = rows.map((r: { message: string; salt: string }) => rowLeaf(utf8(r.message), fromHex(r.salt), H));
    const t = treeOf(leaves);
    assert.equal(toHex(t.root), root);
    for (let row = 0; row < rows.length; row++) {
      assert.ok(isRoot(t.root, rootFromRows(rows.length, [row], [leaves[row]], t.prove([row]), H)), `row ${row} of ${rows.length}`);
    }
  }
});

test('a tree of bytes that are no hashes, or of another size, has no root', () => {
  const { tree } = treeOf(leavesOf(7));
  for (const bytes of [0, 1, 31, 33, 7 * 32 - 1]) assert.throws(() => buildTree(new Uint8Array(bytes), H), TypeError, `${bytes} bytes`);
  assert.equal(tree.length, 11 * 32);
  for (const n of [0, 5, 6, 8, 11]) assert.throws(() => treeRoot(tree, n, H), TypeError, `${n} rows`);
  assert.throws(() => treeRoot(tree.subarray(1), 7, H), TypeError);
});

test('a root is its own bytes, not a window on the tree or on a leaf', () => {
  const { tree, leaves, root } = treeOf(leavesOf(1));
  const before = toHex(root);
  const proven = rootFromRows(1, [0], leaves, [], H)!;
  tree.fill(0);
  leaves[0].fill(0);
  assert.deepEqual([toHex(root), toHex(proven)], [before, before]);
});

test('a proof holds the missing siblings from the bottom up, then the missing peaks', () => {
  const places = (n: number, rows: number[]) => {
    const asked: string[] = [];
    const proof = proveRows((layer, i) => { asked.push(`${layer}:${i}`); return hash(asked.at(-1)!); }, n, rows, H);
    assert.deepEqual(proof.map(toHex), asked.map((place) => toHex(hash(place))));
    return asked.join(' ');
  };
  assert.equal(places(1, [0]), '');
  assert.equal(places(8, [5]), '0:4 1:3 2:0');
  assert.equal(places(8, [0, 5]), '0:1 0:4 1:1 1:3');
  // Seven rows are peaks of four, two and one.
  assert.equal(places(7, [6]), '2:0 1:2');
  assert.equal(places(7, [1]), '0:0 1:1 1:2 0:6');
  assert.equal(places(11, [2, 3, 8]), '0:9 1:0 2:1 0:10');
  assert.equal(places(11, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), '');
});

test("in a tree of one peak, one row's proof is the primitives' proof", () => {
  const t = treeOf(leavesOf(64));
  const { view } = verusTree(t.leaves);
  for (let row = 0; row < 64; row++) {
    const p = new MMRProof();
    view.getProof(p, row);
    assert.deepEqual(t.prove([row]).map(toHex), p.proofSequence[0].branch.map(toHex));
  }
});

test('every set of rows of a small tree proves', () => {
  for (let n = 1; n <= 9; n++) {
    const t = treeOf(leavesOf(n));
    for (let set = 1; set < 2 ** n; set++) {
      const rows = Array.from({ length: n }, (_, i) => i).filter((i) => set & (1 << i));
      assert.ok(isRoot(t.root, rootFromRows(n, rows, t.of(rows), t.prove(rows), H)), `${rows} of ${n}`);
    }
  }
});

test('300 random sets of rows prove, and nothing but the one proof does', () => {
  for (let run = 0; run < 300; run++) {
    const n = 1 + below(run < 200 ? 50 : 400);
    const t = treeOf(leavesOf(n));
    const rows = someRows(n, 1 + below(n <= 50 ? 12 : 100));
    const leaves = t.of(rows);
    const proof = t.prove(rows);
    const name = `${rows.length} of ${n} rows`;
    assert.ok(isRoot(t.root, rootFromRows(n, rows, leaves, proof, H)), name);
    const refused = (what: string, r = rows, l = leaves, p = proof, count = n) =>
      assert.ok(!isRoot(t.root, rootFromRows(count, r, l, p, H)), `${name}: ${what}`);
    const isNull = (what: string, r: number[], l: Uint8Array[], p: Uint8Array[]) =>
      assert.equal(rootFromRows(n, r, l, p, H), null, `${name}: ${what}`);

    // Every hash and every pair of a proof of up to 12, and of a longer one some.
    const places = proof.map((_, k) => k).filter(() => proof.length <= 12 || below(proof.length) < 8);
    for (const k of places) {
      const flipped = proof[k].slice();
      flipped[below(32)] ^= 1 << below(8);
      refused(`hash ${k} changed`, rows, leaves, proof.with(k, flipped));
      isNull(`hash ${k} left out`, rows, leaves, proof.toSpliced(k, 1));
      isNull(`hash ${k} twice`, rows, leaves, proof.toSpliced(k, 0, proof[k]));
      for (const j of places) if (j > k) refused(`hashes ${k} and ${j} swapped`, rows, leaves, proof.with(k, proof[j]).with(j, proof[k]));
    }
    isNull('one hash too many', rows, leaves, [...proof, hash('extra')]);

    const k = below(rows.length);
    const flipped = leaves[k].slice();
    flipped[below(32)] ^= 1 << below(8);
    refused('a leaf changed', rows, leaves.with(k, flipped));
    if (rows.length > 1) {
      const j = (k + 1) % rows.length;
      refused('two leaves swapped', rows, leaves.with(k, leaves[j]).with(j, leaves[k]));
    }
    refused('one row too few', rows.toSpliced(k, 1), leaves.toSpliced(k, 1));
    const other = Array.from({ length: n }, (_, i) => i).filter((i) => !rows.includes(i));
    if (other.length > 0) {
      const row = other[below(other.length)];
      const at = rows.filter((r) => r < row).length;
      refused('one row too many', rows.toSpliced(at, 0, row), leaves.toSpliced(at, 0, t.leaves[row]));
      refused('one row for another', rows.with(k, row).sort((a, b) => a - b));
    }
  }
});

test('rows that are repeated, out of order, out of range or no numbers are refused', () => {
  const t = treeOf(leavesOf(7));
  const l = t.leaves;
  const isNullOf = (n: unknown, rows: unknown, leaves: Uint8Array[], proof: Uint8Array[]) =>
    assert.equal(rootFromRows(n as number, rows as number[], leaves, proof, H), null, `${String(rows)} of ${String(n)}`);
  const isNull = (rows: unknown, leaves: Uint8Array[], proof: Uint8Array[]) => isNullOf(7, rows, leaves, proof);

  assert.ok(isRoot(t.root, rootFromRows(7, [2, 3], [l[2], l[3]], t.prove([2, 3]), H)));
  for (const rows of [[2, 2], [3, 2], [2, 7], [2, 2 ** 32 + 3], [-1, 3], [2, 2.5], [2, NaN], [2, Infinity], [2, '3'], [2, 3n], [2, null], [2, , ], [, 3]]) {
    isNull(rows, [l[2], l[3]], t.prove([2, 3]));
    assert.throws(() => proveRows(t.node, 7, rows as number[], H), TypeError);
  }
  isNull([3, 2], [l[3], l[2]], t.prove([2, 3]));
  // Row 2 twice, with the hashes for both.
  isNull([2, 2], [l[2], l[2]], [l[3], l[3], ...t.prove([2, 3])]);
  // No rows prove nothing, even if the peaks are right.
  isNull([], [], [t.node(2, 0), t.node(1, 2), t.node(0, 6)]);
  assert.throws(() => proveRows(t.node, 7, [], H), TypeError);
  for (const n of [0, 7.5, NaN, MAX_ROOT_ROWS + 1]) assert.throws(() => proveRows(t.node, n, [0], H), TypeError, `${n} rows`);
  // An empty place is not a row: what it consumes would otherwise be dropped unseen.
  isNull([6, , ], [l[6], hash('anything')], [hash('x'), hash('y'), t.node(2, 0), t.node(1, 2)]);

  const all = [0, 1, 2, 3, 4, 5, 6];
  assert.ok(isRoot(t.root, rootFromRows(7, all, l, [], H)));
  for (const n of [0, -7, 7.5, NaN, Infinity, 6, 2 ** 31, 2 ** 32 - 1, MAX_ROOT_ROWS + 1, '7', 7n, null, undefined, {}]) isNullOf(n, all, l, []);
});

test('anything that is not a list of hashes is refused, and nothing throws', () => {
  const t = treeOf(leavesOf(7));
  const rows = [2, 4];
  const proof = t.prove(rows);
  const good = t.of(rows);
  const isNull = (r: unknown, l: unknown, p: unknown) => assert.equal(rootFromRows(7, r as number[], l as Uint8Array[], p as Uint8Array[], H), null);
  assert.ok(isRoot(t.root, rootFromRows(7, rows, good, proof, H)));
  for (const junk of [undefined, null, 7, 'rows', {}, { length: 2 }, new Map(), new Uint8Array(64), () => 0, Symbol('x')]) {
    isNull(junk, good, proof);
    isNull(rows, junk, proof);
    isNull(rows, good, junk);
  }
  for (const bad of [undefined, null, 'x'.repeat(32), good[0].subarray(1), concat(good[0], Uint8Array.of(0)), Array.from(good[0]), { length: 32 }, new Uint16Array(32)]) {
    isNull(rows, [good[0], bad], proof);
    for (let k = 0; k < proof.length; k++) isNull(rows, good, proof.with(k, bad as Uint8Array));
  }
  isNull(rows, [good[0], , ], proof);
  isNull(rows, good, [...proof.slice(0, -1), , ]);
  isNull(rows, good.slice(0, 1), proof);
  isNull(rows, [...good, good[0]], proof);
});

test('a proof of the wrong length is refused before anything is hashed', () => {
  const t = treeOf(leavesOf(300));
  const rows = [3, 77, 250];
  const proof = t.prove(rows);
  let hashed = 0;
  const counting: Hashes = { ...H, blake2b: (b) => { hashed += 1; return H.blake2b(b); } };
  assert.ok(isRoot(t.root, rootFromRows(300, rows, t.of(rows), proof, counting)));
  assert.ok(hashed > 0);
  hashed = 0;
  for (const wrong of [[], proof.slice(1), [...proof, proof[0]]]) assert.equal(rootFromRows(300, rows, t.of(rows), wrong, counting), null);
  assert.equal(hashed, 0);
});

test('a root does not say how many rows it is over: the count is for the caller to compare', () => {
  const t = treeOf(leavesOf(3));
  const asTwoRows = rootFromRows(2, [1], [t.leaves[2]], [t.node(1, 0)], H);
  assert.ok(isRoot(t.root, asTwoRows), 'row 2 of 3 passes for row 1 of 2');
  assert.ok(isRoot(t.root, rootFromRows(3, [2], [t.leaves[2]], [t.node(1, 0)], H)));
});

test('the most rows of a sale, out of the largest edition', () => {
  // All leaves alike, so that one node stands for each layer and 2,000,000 rows need no tree.
  const layers = [hash('every row')];
  for (let layer = 1; layer < 21; layer++) layers.push(hashPair(layers[layer - 1], layers[layer - 1], H));
  // 2,000,000 in binary has ones at these places, and each is a peak.
  let peaks = [20, 19, 18, 17, 15, 10, 7].map((layer) => layers[layer]);
  while (peaks.length > 1) peaks = peaks.flatMap((p, k) => (k % 2 ? [] : k + 1 < peaks.length ? [hashPair(p, peaks[k + 1], H)] : [p]));

  const rows = Array.from({ length: 20000 }, (_, k) => k * 100 + 99);
  const hashes = proveRows((layer) => layers[layer], MAX_ROOT_ROWS, rows, H);
  assert.ok(hashes.length > 130000);
  const leaves = rows.map(() => layers[0]);
  assert.ok(isRoot(peaks[0], rootFromRows(MAX_ROOT_ROWS, rows, leaves, hashes, H)));

  const bytes = encodeProof({ contentSalt: hash('content'), rowsInEdition: MAX_ROOT_ROWS, indexes: rows, salts: leaves, hashes });
  assert.ok(bytes.length < 16777216, 'one part holds it');
  const back = decodeProof(bytes);
  assert.deepEqual(back.indexes, rows);
  assert.equal(back.hashes.length, hashes.length);
});

const proofOf = (rowsInEdition: number, indexes: number[], hashes = 0): RowProof => ({
  contentSalt: hash('content'),
  rowsInEdition,
  indexes,
  salts: rowsInEdition === 0 ? [] : indexes.map((i) => hash(`salt ${i}`)),
  hashes: Array.from({ length: hashes }, (_, k) => hash(`hash ${k}`)),
});
const refuses = (fn: () => unknown, what = '') =>
  assert.throws(fn, (e) => e instanceof SealError && e.code === 'SEAL_WIRE', `${what}: expected SEAL_WIRE`);

test('the bytes of a proof', () => {
  const text = (...parts: string[]) => parts.join('');
  const p = proofOf(0x01020304, [5, 0x00a0b0c0], 1);
  assert.equal(toHex(encodeProof(p)), text(
    '01', toHex(hash('content')), '04030201', '02000000', '05000000', 'c0b0a000',
    toHex(hash('salt 5')), toHex(hash(`salt ${0x00a0b0c0}`)), '01000000', toHex(hash('hash 0')),
  ));
  // An edition without a root: the row numbers, and no salts or hashes.
  assert.equal(toHex(encodeProof(proofOf(0, [4294967295, 1]))), text(
    '01', toHex(hash('content')), '00000000', '02000000', 'ffffffff', '01000000', '00000000',
  ));
});

test('a proof reads back as it was, its rows in the order of the answer', () => {
  for (const p of [proofOf(1, [0]), proofOf(50, [9, 3, 41, 0], 7), proofOf(4294967295, [4294967294], 40), proofOf(0, [7, 2, 5]), proofOf(0, []), proofOf(3, [])]) {
    const bytes = encodeProof(p);
    assert.deepEqual(decodeProof(bytes), p);
    // In a Buffer, and in the middle of a larger one.
    const inside = Buffer.concat([Buffer.alloc(3, 9), bytes, Buffer.alloc(3, 9)]).subarray(3, -3);
    const read = decodeProof(inside);
    inside.fill(0);
    assert.deepEqual(read, p, 'what was read is a copy');
  }
});

test('a proof that is cut short or too long is refused', () => {
  for (const p of [proofOf(50, [9, 3], 3), proofOf(0, [9, 3])]) {
    const bytes = encodeProof(p);
    for (let n = 0; n < bytes.length; n++) refuses(() => decodeProof(bytes.subarray(0, n)), `${n} bytes`);
    refuses(() => decodeProof(concat(bytes, Uint8Array.of(0))), 'one byte more');
    refuses(() => decodeProof(concat(bytes, hash('more'))), 'one hash more');
  }
  for (const junk of [undefined, null, 7, 'proof', {}, [1, 2], new ArrayBuffer(80), new Uint16Array(80)]) refuses(() => decodeProof(junk as any), String(junk));
});

test('a proof of another version, or with hashes but no root, is refused', () => {
  const bytes = encodeProof(proofOf(50, [9, 3], 3));
  for (const version of [0, 2, 129, 255]) refuses(() => decodeProof(concat(Uint8Array.of(version), bytes.subarray(1))), `version ${version}`);
  // Byte 33 is where the row count starts, and 50 is less than 256.
  const noRoot = bytes.slice();
  noRoot[33] = 0;
  refuses(() => decodeProof(noRoot), 'salts without a root');
  const plain = encodeProof(proofOf(0, [9, 3]));
  const withHash = concat(plain.subarray(0, -4), Uint8Array.of(1, 0, 0, 0), hash('hash'));
  refuses(() => decodeProof(withHash), 'a hash without a root');
});

test('a claim larger than the bytes that came is refused before anything is made of it', () => {
  const head = concat(Uint8Array.of(1), hash('content'));
  const u32 = (n: number) => Uint8Array.of(n, n >>> 8, n >>> 16, n >>> 24);
  const claims = [
    concat(Uint8Array.of(1), u32(4294967295), u32(4294967295), u32(4294967295), u32(4294967295)),
    concat(head, u32(4294967295), u32(4294967295)),
    concat(head, u32(0), u32(4294967295), u32(0)),
    concat(head, u32(4294967295), u32(0), u32(4294967295)),
    concat(head, u32(9), u32(2), u32(0), u32(1), hash('salt')),
    concat(head, u32(9), u32(1), u32(0), hash('salt'), u32(134217728)),
  ];
  const before = process.memoryUsage().arrayBuffers;
  const start = performance.now();
  for (let run = 0; run < 1000; run++) for (const bytes of claims) refuses(() => decodeProof(bytes));
  assert.ok(performance.now() - start < 2000);
  assert.ok(process.memoryUsage().arrayBuffers - before < 2 ** 26);
});

test('only a proof that reads back can be written', () => {
  const p = proofOf(50, [9, 3], 2);
  const bad: [string, object][] = [
    ['a salt too few', { salts: p.salts.slice(1) }],
    ['a salt too many', { salts: [...p.salts, hash('x')] }],
    ['a short salt', { salts: [p.salts[0], p.salts[1].subarray(1)] }],
    ['a short hash', { hashes: [p.hashes[0].subarray(1), p.hashes[1]] }],
    ['a long hash', { hashes: [concat(p.hashes[0], p.hashes[1])] }],
    ['a hash that is no bytes', { hashes: [p.hashes[0], Array.from(p.hashes[1])] }],
    ['a short content salt', { contentSalt: p.contentSalt.subarray(1) }],
    ['a negative row', { indexes: [9, -1] }],
    ['half a row', { indexes: [9, 0.5] }],
    ['a row above 32 bits', { indexes: [9, 2 ** 32] }],
    ['a count above 32 bits', { rowsInEdition: 2 ** 32 }],
    ['a negative count', { rowsInEdition: -1 }],
    // A hole is easily passed over, and would leave zeros in its place.
    ['a hole in the rows', { indexes: [9, , ] }],
    ['a hole in the salts', { salts: [p.salts[0], , ] }],
    ['a hole in the hashes', { hashes: [p.hashes[0], , ] }],
    ['salts without a root', { rowsInEdition: 0, hashes: [] }],
    ['hashes without a root', { rowsInEdition: 0, salts: [] }],
  ];
  for (const [what, change] of bad) refuses(() => encodeProof({ ...p, ...change }), what);
});

test('a seller proves the rows of an answer, and the buyer checks them', () => {
  const lines = Array.from({ length: 500 }, (_, i) => utf8(`{"id":${i}}`));
  const salts = lines.map((_, i) => hash(`salt ${i}`));
  const t = treeOf(lines.map((line, i) => rowLeaf(line, salts[i], H)));
  const rising = (a: number, b: number) => a - b;

  const answer = [407, 12, 499, 13, 0];
  const bytes = encodeProof({
    contentSalt: hash('content'), rowsInEdition: 500, indexes: answer, salts: answer.map((i) => salts[i]), hashes: t.prove([...answer].sort(rising)),
  });

  const p = decodeProof(bytes);
  const bought = p.indexes.map((index, k) => ({ index, leaf: rowLeaf(lines[answer[k]], p.salts[k], H) }));
  bought.sort((a, b) => a.index - b.index);
  const check = (rows = bought) => rootFromRows(p.rowsInEdition, rows.map((r) => r.index), rows.map((r) => r.leaf), p.hashes, H);
  assert.ok(isRoot(t.root, check()));
  const invented = rowLeaf(utf8('{"id":9999}'), p.salts[0], H);
  assert.ok(!isRoot(t.root, check(bought.with(4, { ...bought[4], leaf: invented }))));
});
