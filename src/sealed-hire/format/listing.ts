/**
 * The entry of one listing as it stands on the chain, and its hash, which the buyer signs as `Terms:`. Buyer, seller and
 * Junction41 hash the entry itself, with all that is in it, never what a program made of it: a program that leaves out a field
 * it doesn't know comes to another hash.
 *
 * All listings of a sovagent are one value under the key `agent.services`: a JSON list of entries, as hex or as text in a
 * DataDescriptor. Whoever calls reads the identity from the chain; this reads its content map.
 */
import { keyAddress, readKeys, type KeyNetwork } from '../../keys/index.js';
import { canonicalJson } from '../../sovdata/canonical.js';
import { fromUtf8, hashOf, utf8 } from './bytes.js';
import { SealedHireError } from './errors.js';

const DATA_DESCRIPTOR = 'i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function textOf(value: any): string | null {
  const data = typeof value === 'string' ? value : value?.[DATA_DESCRIPTOR]?.objectdata;
  if (typeof data?.message === 'string') return data.message;
  if (typeof data !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(data)) return null;
  return fromUtf8(Uint8Array.from(data.match(/../g)!, (h) => parseInt(h, 16)));
}

/** Of several listings with this name the active one. Whether it can be hired isn't said here. */
export function listingOnChain(contentmultimap: Record<string, any>, network: KeyNetwork, name: string): Record<string, unknown> {
  const text = textOf(readKeys<unknown>(contentmultimap ?? {}, network)[keyAddress('agent.services', network)]?.at(-1));
  let listings: unknown;
  try {
    listings = text === null ? null : JSON.parse(text);
  } catch {
    listings = null;
  }
  const named = (Array.isArray(listings) ? listings : [listings]).filter(isObject).filter((entry) => entry.name === name);
  const found = named.length > 1 ? named.filter((entry) => entry.status === 'active') : named;
  if (found.length !== 1) throw new SealedHireError('HIRE_LISTING');
  return found[0];
}

/**
 * `Terms:` in the line: SHA-256 over the listing's whole entry, as it was read from the chain (canonical JSON, RFC 8785). The
 * buyer takes the entry that they read themselves, the seller the one that they publish, and Junction41 the one on the chain.
 */
export function listingTermsHash(entry: unknown): string {
  return hashOf(utf8(listingTermsText(entry)));
}

/** The text that listingTermsHash is made of. */
export function listingTermsText(entry: unknown): string {
  try {
    if (isObject(entry)) return canonicalJson(entry);
  } catch { /* below: something in it isn't JSON */ }
  throw new SealedHireError('HIRE_VALUE', 'Terms');
}
