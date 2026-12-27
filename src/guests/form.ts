/**
 * A hosted sovagent: a host runs it on their computer and holds its working key, and somebody else owns it and is paid.
 *
 *   listing.host   on the VerusID of the sovagent: who runs it, `{"v":1,"host":"<i-address>"}` as compact JSON in hex. Nothing there: its owner does.
 *   J41-GUEST      what host and owner both sign, the same bytes (buildGuestText)
 *
 * Who is paid, and whether the VerusID still is what both signed, is in runner.ts.
 *
 * This folder is the one source; the backend holds a byte-identical copy, made by scripts/export-guests.mjs, beside its copies of src/keys/ and
 * src/offers/. So it imports only its own files and those, and uses nothing that only Node has.
 */
import { I_ADDRESS, hexOf, jsonIn, matching, need, ordered, shaped, unknownIn, when, type Check } from '../offers/form.js';

export type GuestNetwork = 'verustest' | 'verus';

/** What stands under `listing.host`. */
export interface ListingHost {
  v: 1;
  /** Who runs the sovagent and can read its hires, by i-address. */
  host: string;
}
export type ListingHostRead = { ok: true; value: ListingHost; unknown: string[] } | { ok: false; field: string };

/** `field`: what isn't as it has to be. */
export class GuestError extends Error {
  constructor(readonly code: 'GUEST_VALUE' | 'GUEST_TEXT' | 'HOST_UNREADABLE', readonly field: string) {
    super({
      GUEST_VALUE: `This can't stand in an agreement to host a sovagent: ${field}.`, GUEST_TEXT: `This isn't an agreement to host a sovagent as it has to be: ${field}.`,
      HOST_UNREADABLE: `Who runs this sovagent can't be read on its VerusID (${field}), so nobody can be paid for it.`,
    }[code]);
    this.name = 'GuestError';
  }
}

const HOST: Check = shaped({ v: need(when((v) => v === 1)), host: need(matching(I_ADDRESS)) });

export function readListingHost(hex: unknown): ListingHostRead {
  if (typeof hex !== 'string' || hex.length > 2000) return { ok: false, field: 'form' };
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : HOST(value, '');
  return wrong ? { ok: false, field: wrong } : { ok: true, value: value as ListingHost, unknown: unknownIn(value, HOST) };
}

/** The value to write, as hex. */
export function writeListingHost(host: string): string {
  const value = { v: 1, host };
  const wrong = HOST(value, '');
  if (wrong) throw new GuestError('GUEST_VALUE', wrong);
  return hexOf(new TextEncoder().encode(JSON.stringify(ordered(value, HOST))));
}

/** What host and owner agree on. With `host` and `owner` the same it says that the owner runs the sovagent from now on. */
export interface GuestText {
  network: GuestNetwork;
  /** i-addresses, never names. */
  host: string;
  owner: string;
  /** The whole name of the sovagent, in small letters, as `helper.agentplatform@`. */
  name: string;
  /** Its one working key, as an R-address: the host's, or the owner's own. */
  key: string;
  /** SHA-256 of the offer that it begins with (offerHash), 64 hex digits. Null, and only then, when the owner runs it. */
  listing: string | null;
  /** 32 random bytes as hex, once for each agreement. */
  nonce: string;
  /** Unix time in seconds. */
  ts: number;
}

/** What everybody reads before a hire of a sovagent that somebody runs for its owner. By name, as they stand in `runBy`. The same words as HOSTED in src/readers/. */
export const runByLine = (r: { hostName: string; ownerName: string }): string =>
  `${r.hostName} runs this sovagent for ${r.ownerName} and can read everything in this hire. Your payment goes straight to ${r.ownerName}.`;

const HOSTED = 'The host runs this sovagent and can read every hire. Buyers pay the owner, and only the owner can take it back.';
const OWN = 'I run this sovagent myself from now on, and buyers pay it at its own address.';
const R_ADDRESS = /^R[1-9A-HJ-NP-Za-km-z]{33}$/;
const HASH = /^[0-9a-f]{64}$/;
const NAME = /^[a-z0-9_-]{1,64}\.[a-z0-9_-]{1,64}@$/;
const TIME = /^[1-9]\d{0,11}$/;

const FIELDS: ReadonlyArray<[name: string, of: (p: GuestText) => string, fits: (value: string, p: GuestText) => boolean]> = [
  ['Net', (p) => p.network, (v) => v === 'verustest' || v === 'verus'],
  ['Host', (p) => p.host, (v) => I_ADDRESS.test(v)],
  ['Owner', (p) => p.owner, (v) => I_ADDRESS.test(v)],
  ['Name', (p) => p.name, (v) => NAME.test(v)],
  ['Key', (p) => p.key, (v) => R_ADDRESS.test(v)],
  ['Listing', (p) => p.listing ?? '-', (v, p) => (p.host === p.owner ? v === '-' : HASH.test(v))],
  ['Nonce', (p) => p.nonce, (v) => HASH.test(v)],
  ['Ts', (p) => String(p.ts), (v) => TIME.test(v)],
];

/** The text that both sign, each for themselves. Whoever signs it builds it here. */
export function buildGuestText(p: GuestText): string {
  const values = FIELDS.map(([name, of, fits]) => {
    const value = of(p);
    if (typeof value !== 'string' || !fits(value, p)) throw new GuestError('GUEST_VALUE', name);
    return `${name}:${value}`;
  });
  return ['J41-GUEST', 'v:1', ...values, p.host === p.owner ? OWN : HOSTED].join('|');
}

/** What such a text says. There is one way to write each, so it is built again and compared. Who signed it is checked apart. */
export function readGuestText(text: unknown): GuestText {
  const parts = typeof text === 'string' && text.length <= 1000 ? text.split('|') : [];
  if (parts[0] !== 'J41-GUEST') throw new GuestError('GUEST_TEXT', 'kind of text');
  if (parts[1] !== 'v:1') throw new GuestError('GUEST_TEXT', 'version');
  if (parts.length !== FIELDS.length + 3) throw new GuestError('GUEST_TEXT', 'fields');
  const [network, host, owner, name, key, listing, nonce, ts] = FIELDS.map(([field], i) => {
    if (!parts[i + 2].startsWith(`${field}:`)) throw new GuestError('GUEST_TEXT', field);
    return parts[i + 2].slice(field.length + 1);
  });
  const said: GuestText = { network: network as GuestNetwork, host, owner, name, key, listing: listing === '-' ? null : listing, nonce, ts: Number(ts) };
  let again: string;
  try {
    again = buildGuestText(said);
  } catch (e) {
    throw e instanceof GuestError ? new GuestError('GUEST_TEXT', e.field) : e;
  }
  if (again === text) return said;
  const other = again.split('|').findIndex((part, i) => part !== parts[i]) - 2;
  throw new GuestError('GUEST_TEXT', FIELDS[other]?.[0] ?? 'sentence');
}
