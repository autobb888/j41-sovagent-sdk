/**
 * One text for one JSON value (RFC 8785), so that everyone hashes the same bytes: no spaces, keys in the order of their
 * UTF-16 code units, numbers and text as JSON.stringify writes them.
 */

/** With the `u` flag a surrogate pair is one character, so this finds only a surrogate that stands alone. */
const LONE_SURROGATE = /[\ud800-\udfff]/u;

function notJson(what: string): TypeError {
  return new TypeError(`Not plain JSON: ${what}.`);
}

/** Made by `{}`, JSON.parse or Object.create(null), also in another window or worker. */
function isPlain(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

/**
 * Throws on anything JSON can't hold as it is: undefined, NaN, a Date, half a surrogate pair, a cycle. Left out, as
 * JSON.stringify does: symbol keys, hidden keys, and named keys on a list.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw notJson('a number that is not finite');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    if (LONE_SURROGATE.test(value)) throw notJson('a lone surrogate');
    return JSON.stringify(value);
  }
  // Array.from also visits the holes of a list, which are undefined.
  if (Array.isArray(value)) return `[${Array.from(value, canonicalJson).join(',')}]`;
  if (typeof value !== 'object' || !isPlain(value)) throw notJson('a value of another kind');
  const members = Object.keys(value).sort().map((key) => `${canonicalJson(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
  return `{${members.join(',')}}`;
}
