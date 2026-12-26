/**
 * Unpacks what a zip calls "deflated" (RFC 1951). Our own, because it has to stop at the byte that is one too many, to say where the
 * packed bytes end, and to give the same answer in Node and in every browser.
 */

export type Inflated =
  /** `used`: how many of the packed bytes it took. */
  | { ok: true; bytes: Uint8Array; used: number }
  /** MORE: more than `most` bytes come out. */
  | { ok: false; why: 'BROKEN' | 'MORE' };

const MAX_BITS = 15;
/** Codes up to this length are looked up at once, longer ones bit by bit. The table is small, because each block makes a new one. */
const FAST_BITS = 9;

const LENGTH_FROM = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const BACK_FROM = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const BACK_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
/** In this order stand the lengths of the codes that the lengths are written with. */
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

class Broken extends Error {}
class More extends Error {}

interface Code {
  /** How many codes have each length. */
  count: Uint16Array;
  /** The symbols, in the order of their codes. */
  symbols: Uint16Array;
  /** By the next bits: symbol * 16 + length, or 0. */
  fast: Uint16Array;
}

/** The code whose symbols have these lengths. `mayBeOne`: a single code of one bit may stand alone. */
function codeOf(lengths: Uint8Array, mayBeOne: boolean): Code {
  const count = new Uint16Array(MAX_BITS + 1);
  for (const length of lengths) count[length]++;
  const used = lengths.length - count[0];
  let left = 1;
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    left = left * 2 - count[bits];
    if (left < 0) throw new Broken();
  }
  if (left > 0 && used > 0 && !(mayBeOne && used === 1 && count[1] === 1)) throw new Broken();

  const [from, first] = [new Uint16Array(MAX_BITS + 2), new Uint16Array(MAX_BITS + 2)];
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    from[bits + 1] = from[bits] + count[bits];
    first[bits + 1] = (first[bits] + count[bits]) * 2;
  }
  const [symbols, fast] = [new Uint16Array(used), new Uint16Array(1 << FAST_BITS)];
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const bits = lengths[symbol];
    if (bits === 0) continue;
    symbols[from[bits]++] = symbol;
    let code = first[bits]++;
    if (bits > FAST_BITS) continue;
    let turned = 0;
    for (let i = 0; i < bits; i++, code >>= 1) turned = turned * 2 + (code & 1);
    for (let at = turned; at < fast.length; at += 1 << bits) fast[at] = symbol * 16 + bits;
  }
  count[0] = 0;
  return { count, symbols, fast };
}

const FIXED_LENGTHS = codeOf(Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)), false);
const FIXED_BACKS = codeOf(new Uint8Array(32).fill(5), false);

/** At most `most` bytes, for which it takes the memory at once. */
export function inflate(packed: Uint8Array, most: number): Inflated {
  const out = new Uint8Array(most);
  let [size, at, held, bits] = [0, 0, 0, 0];

  const fill = () => {
    while (bits <= 24 && at < packed.length) {
      held |= packed[at++] << bits;
      bits += 8;
    }
  };
  const take = (n: number): number => {
    if (bits < n) fill();
    if (bits < n) throw new Broken();
    const value = held & ((1 << n) - 1);
    held >>>= n;
    bits -= n;
    return value;
  };
  const symbolOf = ({ count, symbols, fast }: Code): number => {
    if (bits < MAX_BITS) fill();
    const found = fast[held & ((1 << FAST_BITS) - 1)];
    if (found !== 0) {
      take(found & 15);
      return found >> 4;
    }
    for (let [length, code, first, from] = [1, 0, 0, 0]; length <= MAX_BITS; length++) {
      code += take(1);
      if (code - first < count[length]) return symbols[from + code - first];
      from += count[length];
      first = (first + count[length]) * 2;
      code *= 2;
    }
    throw new Broken();
  };

  const asItIs = () => {
    take(bits % 8);
    const length = take(16);
    if (take(16) !== (length ^ 0xffff)) throw new Broken();
    at -= bits / 8;
    [held, bits] = [0, 0];
    if (length > packed.length - at) throw new Broken();
    if (length > most - size) throw new More();
    out.set(packed.subarray(at, at + length), size);
    at += length;
    size += length;
  };
  const codes = (): [Code, Code] => {
    const [lengths, backs, own] = [take(5) + 257, take(5) + 1, take(4) + 4];
    if (lengths > 286 || backs > 30) throw new Broken();
    const ownLengths = new Uint8Array(19);
    for (let i = 0; i < own; i++) ownLengths[ORDER[i]] = take(3);
    const code = codeOf(ownLengths, false);
    const all = new Uint8Array(lengths + backs);
    for (let i = 0; i < all.length;) {
      const symbol = symbolOf(code);
      if (symbol < 16) {
        all[i++] = symbol;
        continue;
      }
      if (symbol === 16 && i === 0) throw new Broken();
      const value = symbol === 16 ? all[i - 1] : 0;
      const times = symbol === 16 ? 3 + take(2) : symbol === 17 ? 3 + take(3) : 11 + take(7);
      if (times > all.length - i) throw new Broken();
      all.fill(value, i, i + times);
      i += times;
    }
    if (all[256] === 0) throw new Broken();
    return [codeOf(all.subarray(0, lengths), true), codeOf(all.subarray(lengths), true)];
  };
  const block = (lengths: Code, backs: Code) => {
    for (;;) {
      const symbol = symbolOf(lengths);
      if (symbol === 256) return;
      if (symbol < 256) {
        if (size === most) throw new More();
        out[size++] = symbol;
        continue;
      }
      if (symbol > 285) throw new Broken();
      const length = LENGTH_FROM[symbol - 257] + take(LENGTH_BITS[symbol - 257]);
      const back = symbolOf(backs);
      if (back > 29) throw new Broken();
      const distance = BACK_FROM[back] + take(BACK_BITS[back]);
      if (distance > size) throw new Broken();
      if (length > most - size) throw new More();
      for (const end = size + length; size < end; size++) out[size] = out[size - distance];
    }
  };

  try {
    for (let isLast = false; !isLast;) {
      isLast = take(1) === 1;
      const kind = take(2);
      if (kind === 0) asItIs();
      else if (kind === 1) block(FIXED_LENGTHS, FIXED_BACKS);
      else if (kind === 2) block(...codes());
      else throw new Broken();
    }
  } catch (e) {
    if (e instanceof Broken) return { ok: false, why: 'BROKEN' };
    if (e instanceof More) return { ok: false, why: 'MORE' };
    throw e;
  }
  return { ok: true, bytes: size === most ? out : out.slice(0, size), used: at - Math.floor(bits / 8) };
}
