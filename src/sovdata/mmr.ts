/**
 * One root over all the rows of an edition, built as a Verus node builds it (a Merkle mountain range), and one proof
 * that some rows belong to it.
 *
 *  - A row's leaf is the sha256 of its line and then its 32-byte salt. Any two nodes side by side make one node of the
 *    layer above, and a node left over at the end of a layer stays where it is: it is a peak.
 *  - The root joins the peaks, highest first: two by two, again and again, the last one waiting if it has no partner.
 *  - A proof is the nodes that the rows themselves don't give: the missing siblings, layer by layer from the bottom and
 *    from left to right, then the missing peaks, highest first. So a set of rows has exactly one proof.
 *  - A tree is all its layers in one piece, bottom first, 32 bytes a node.
 *
 * A root doesn't say how many rows it is over: with one and the same proof, the last of 3 rows also passes for the last
 * of 2. So whoever checks a proof first compares its row count with the catalog's. Until then a row's number means nothing.
 */
import { concat } from './bytes.js';
import type { Hashes } from './hashes.js';

/** The most rows an edition can have and still get a root. */
export const MAX_ROOT_ROWS = 2000000;

const HASH_BYTES = 32;

function isRowCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_ROOT_ROWS;
}

/** Rising, so that no row is there twice, and at least one. */
function isRowList(rows: unknown, n: number): rows is number[] {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  let last = -1;
  // for-of also visits the holes of a list, which are undefined.
  for (const row of rows) {
    if (!Number.isInteger(row) || row <= last || row >= n) return false;
    last = row;
  }
  return true;
}

function isHashList(list: unknown): list is Uint8Array[] {
  if (!Array.isArray(list)) return false;
  for (const x of list) if (!(x instanceof Uint8Array) || x.length !== HASH_BYTES) return false;
  return true;
}

export function rowLeaf(line: Uint8Array, salt: Uint8Array, h: Hashes): Uint8Array {
  // Text would become a line of zeros, and the root would stand for rows nobody has.
  if (!(line instanceof Uint8Array)) throw new TypeError('A line must be bytes.');
  // With a salt of another length, bytes could move between the line and the salt without changing the leaf.
  if (!(salt instanceof Uint8Array) || salt.length !== HASH_BYTES) throw new TypeError('A salt must be 32 bytes.');
  return h.sha256(concat(line, salt));
}

export function hashPair(left: Uint8Array, right: Uint8Array, h: Hashes): Uint8Array {
  return h.blake2b(concat(left, right));
}

/** How many nodes each layer has, from the rows up to the single node at the top. */
export function layerSizes(n: number): number[] {
  if (!isRowCount(n)) throw new TypeError(`A row root is over 1 to ${MAX_ROOT_ROWS} rows.`);
  const sizes: number[] = [];
  for (let size = n; size > 0; size >>= 1) sizes.push(size);
  return sizes;
}

/** The tree over the rows' leaves, which come in one piece. It hashes as many pairs as there are rows, without a pause. */
export function buildTree(leaves: Uint8Array, h: Hashes): Uint8Array {
  const sizes = layerSizes(leaves.length / HASH_BYTES);
  const tree = new Uint8Array(sizes.reduce((a, b) => a + b) * HASH_BYTES);
  const node = (at: number) => tree.subarray(at, at + HASH_BYTES);
  tree.set(leaves);
  let below = 0;
  let next = leaves.length;
  for (const size of sizes.slice(1)) {
    const start = next;
    for (let i = 0; i < size; i++) {
      const left = below + i * 2 * HASH_BYTES;
      tree.set(hashPair(node(left), node(left + HASH_BYTES), h), next);
      next += HASH_BYTES;
    }
    below = start;
  }
  return tree;
}

function joinPeaks(peaks: Uint8Array[], h: Hashes): Uint8Array {
  let nodes = peaks;
  while (nodes.length > 1) {
    const above: Uint8Array[] = [];
    for (let i = 0; i < nodes.length; i += 2) above.push(i + 1 < nodes.length ? hashPair(nodes[i], nodes[i + 1], h) : nodes[i]);
    nodes = above;
  }
  // A copy, because a peak that is alone is still the caller's memory.
  return new Uint8Array(nodes[0]);
}

export function treeRoot(tree: Uint8Array, n: number, h: Hashes): Uint8Array {
  const peaks: Uint8Array[] = [];
  let end = 0;
  for (const size of layerSizes(n)) {
    end += size * HASH_BYTES;
    if (size % 2 === 1) peaks.unshift(tree.subarray(end - HASH_BYTES, end));
  }
  if (tree.length !== end) throw new TypeError(`This is not a tree over ${n} rows.`);
  return joinPeaks(peaks, h);
}

/**
 * The way from some rows up to the peaks, which it returns. `missing` is asked for each node that the rows don't give,
 * in the order of the proof.
 */
function climb<T>(
  n: number,
  rows: number[],
  leaves: T[],
  missing: (layer: number, i: number) => T,
  join: (left: T, right: T) => T,
): T[] {
  const sizes = layerSizes(n);
  const reached = new Map<number, T>();
  let places = rows;
  let nodes = leaves;
  sizes.forEach((size, layer) => {
    const placesAbove: number[] = [];
    const nodesAbove: T[] = [];
    for (let k = 0; k < places.length; k++) {
      const i = places[k];
      const node = nodes[k];
      if (i % 2 === 1) {
        nodesAbove.push(join(missing(layer, i - 1), node));
      } else if (i === size - 1) {
        reached.set(layer, node);
        continue;
      } else if (places[k + 1] === i + 1) {
        nodesAbove.push(join(node, nodes[++k]));
      } else {
        nodesAbove.push(join(node, missing(layer, i + 1)));
      }
      placesAbove.push(i >> 1);
    }
    places = placesAbove;
    nodes = nodesAbove;
  });
  const peaks: T[] = [];
  for (let layer = sizes.length - 1; layer >= 0; layer--) {
    if (sizes[layer] % 2 === 1) peaks.push(reached.has(layer) ? reached.get(layer)! : missing(layer, sizes[layer] - 1));
  }
  return peaks;
}

/**
 * The proof for some rows of an edition of `n`. `readNode` gives node `i` of a layer of the seller's tree, where layer 0
 * is the leaves. The rows are in rising order: an answer in another order is sorted first. `_h` isn't used, because the
 * tree already has every node that a proof can hold.
 */
export function proveRows(readNode: (layer: number, i: number) => Uint8Array, n: number, rows: number[], _h: Hashes): Uint8Array[] {
  if (!isRowList(rows, n)) throw new TypeError('A proof needs rows of the edition, in rising order.');
  const proof: Uint8Array[] = [];
  const missing = (layer: number, i: number) => { proof.push(readNode(layer, i)); };
  climb<void>(n, rows, [], missing, () => {});
  return proof;
}

/**
 * The root that these rows and this proof lead to, for the caller to compare with the published one, or null if they
 * lead nowhere: no rows, rows that aren't in rising order or not in an edition of `n`, hashes missing or left over.
 * `leaves` belong to `rows`, one each. An answer in another order is sorted first, its leaves along with it.
 *
 * All of this may be read from a seller's bytes, so anything malformed is null and never an error.
 */
export function rootFromRows(n: number, rows: number[], leaves: Uint8Array[], proof: Uint8Array[], h: Hashes): Uint8Array | null {
  if (!isRowCount(n) || !isRowList(rows, n) || !isHashList(leaves) || !isHashList(proof)) return null;
  if (leaves.length !== rows.length) return null;
  // The same way up without hashing, so that a proof of the wrong length costs next to nothing.
  let needed = 0;
  climb<void>(n, rows, [], () => { needed += 1; }, () => {});
  if (needed !== proof.length) return null;
  let used = 0;
  return joinPeaks(climb(n, rows, leaves, () => proof[used++], (left, right) => hashPair(left, right, h)), h);
}
