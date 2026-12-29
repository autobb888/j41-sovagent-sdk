/**
 * An offer: one listing as it stands on the chain under `listing.offer`, one value for each. The value is compact JSON as hex:
 * exactly what JSON.stringify writes, each name once, and no name of digits alone at any depth, because JavaScript puts those in
 * front. A writer keeps to one order of the fields, a reader takes any. The newest value of an `id` counts (add-up.ts).
 *
 * What isn't understood is refused, never guessed: an unknown value in a known field, or an unknown `status`, closes the offer.
 * An unknown field is kept and named, and nobody acts on it. So is `agent.helpers` with a wrong value, or with a limit that isn't known: the listing stays for hire, and the sovagent hires nobody.
 *
 * This folder is the one source; the backend and the website hold byte-identical copies, made by scripts/export-offers.mjs. So it
 * imports only its own files and @noble (with `.js` endings, which all builds accept), and uses nothing that only Node has.
 */
import { sha256 } from '@noble/hashes/sha2.js';

export type OfferKind = 'agent' | 'compute' | 'data' | 'model' | 'skill';
export const OFFER_KINDS: readonly OfferKind[] = ['agent', 'compute', 'data', 'model', 'skill'];

export interface OfferPrice { currency: string; amount: string }
export interface OfferPack { id: string; name: string; unit: string; units: number; days: number; price: OfferPrice }

/** What the seller promises. Every field is optional: what isn't written follows Junction41's rule (terms.ts). */
export interface OfferPromises {
  /** The least that comes back when the buyer is right, or when nothing was delivered. 0: nothing, in both cases. */
  refundPercent?: number;
  refundHours?: number;
  complainHours?: number;
  rework?: number;
  away?: 'nothing' | 'time';
  stopped?: 'nothing' | 'unused';
  /** The address of a VerusID. Nobody follows it yet: it is shown as "nobody decides". */
  judge?: string;
}

/** What a sovagent may spend on helpers, in the chain's own coin and with Junction41's fee. Only its seller says it: there is no sum of ours. */
export interface HelperLimits {
  /** For all helpers of one hire together. */
  perHire: string;
  /** For this listing in one day, over all its hires. A day goes from midnight to midnight by the clock of the computer that the seller's program runs on. */
  perDay: string;
}

export interface Offer {
  v: 1;
  id: string;
  name: string;
  text?: string;
  category?: string;
  status: 'active' | 'inactive' | 'retired';
  /** What one hire costs, for `agent` and `compute`; for a `model` the least that is paid in advance. Which one counts: priceNow. */
  price?: OfferPrice[];
  sovguard?: 'none' | 'junction41' | 'own';
  terms?: OfferPromises;
  packs?: OfferPack[];
  /** Whether others may show it, and their share. Only with all three, and `open` true. */
  hosting?: { open: boolean; cut?: number; approval?: 'auto' | 'manual' };
  /** Nobody reads it yet, so whatever stands there closes nothing. */
  contract?: unknown;
  /** `length`: how long one hire is, in whole minutes, as `90m`. `helpers`: ask helperLimits, because a wrong value stands here as it came. */
  agent?: { length?: string; type?: string; models?: string[]; can?: string[]; speaks?: string[]; extensionPercent?: number; helpers?: HelperLimits };
  compute?: { length: string; machine?: Record<string, unknown> };
  data?: { catalog: string; turnaround?: number; redo?: { hours?: number } };
  model?: { models: Array<{ model: string; in: string; out: string }>; currency: string; limits?: { requestsPerMinute?: number; tokensPerMinute?: number } };
  skill?: { catalog: string };
}

/** `field`: where it is, as in `terms.refundPercent` or `price[1].amount`; `form` when it isn't the JSON that a value has to be; `size` when it is too long. */
export type OfferRead = { ok: true; offer: Offer; unknown: string[] } | { ok: false; refused: true; field: string };

export class OfferError extends Error {
  constructor(readonly code: 'OFFER_REFUSED' | 'NOT_HEX', readonly field: string) {
    super(code === 'NOT_HEX' ? 'The value of an offer is hex.' : `The offer can't be written: ${field}.`);
    this.name = 'OfferError';
  }
}

/** One value on the chain holds no more; an update refuses a longer one before it signs. */
export const OFFER_MAX_BYTES = 5000;
const MAX_AMOUNT = 1_000_000;

// The checks from here to `listed`, `unknownIn`, `ordered` and `hexOf` are for src/brands/form.ts as well; index.ts doesn't give them out.
export type Check = (value: any, at: string) => string | null;
/** `closes: false`: a wrong value counts as not there. */
interface Field { check: Check; needed?: boolean; closes?: false }
type Shape = Readonly<Record<string, Field>>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const when = (fits: (v: any) => boolean): Check => (v, at) => (fits(v) ? null : at);
export const whole = (min: number, max: number) => when((v) => Number.isSafeInteger(v) && v >= min && v <= max);
const oneOf = (...words: string[]) => when((v) => words.includes(v));
export const matching = (form: RegExp) => when((v) => typeof v === 'string' && form.test(v));
/** Control characters, other line ends, and those that turn the direction of a text: with them one thing reads as another. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
/** Something that a person sees: no blank, nothing without a width. */
const SEEN = /[^\s\p{Cf}\u115f\u1160\u2800\u3164\uffa0]/u;
/** Words for people. Characters as Junction41 counts them: an emoji is one. A line break (\n) only where `isLine` is false. */
export const text = (min: number, max: number, isLine = true) => when((v) => typeof v === 'string' && [...v].length >= min && [...v].length <= max
  && !HIDDEN.test(isLine ? v : v.replace(/\n/g, '')) && !/[\ud800-\udfff]/u.test(v) && (v === '' || SEEN.test(v)));
const list = (max: number, each: Check, min = 0): Check => (v, at) => {
  if (!Array.isArray(v) || v.length < min || v.length > max) return at;
  for (let i = 0; i < v.length; i++) {
    const wrong = each(v[i], `${at}[${i}]`);
    if (wrong) return wrong;
  }
  return null;
};
export const need = (check: Check): Field => ({ check, needed: true });
export const may = (check: Check): Field => ({ check });

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
export const HASH = /^[0-9a-f]{64}$/;
/** A name, never an address and never with @: else one currency would have several. The addresses are in rules/defaults.json. */
const currency = when((v) => typeof v === 'string' && v.length <= 20 && !I_ADDRESS.test(v) && /^[^\s\\/:*?"<>|@.]+(?:\.[^\s\\/:*?"<>|@.]+)*$/.test(v) && /^[\x21-\x7e]+$/.test(v));
/** Text, because a number can read differently in two programs. */
const amount = (decimals: number, isAboveZero = false) => when((v) => typeof v === 'string'
  && new RegExp(`^(?:0|[1-9]\\d{0,6})(?:\\.\\d{1,${decimals}})?$`).test(v) && Number(v) <= MAX_AMOUNT && !(isAboveZero && Number(v) === 0));
/** The longest hire: seven days. */
const LONGEST = 10080;
/** The minutes in `90m`, the one form of a length; null for anything else. */
const minutesIn = (length: unknown): number | null => {
  const m = typeof length === 'string' ? /^([1-9]\d{0,4})m$/.exec(length) : null;
  return m && Number(m[1]) <= LONGEST ? Number(m[1]) : null;
};
const length = (least: number) => when((v) => (minutesIn(v) ?? 0) >= least);

/** An object with these fields, in this order. What it has beside them is allowed, and named by unknownIn. */
export const shaped = (shape: Shape): Check => Object.assign((v: any, at: string) => {
  if (!isObject(v)) return at || 'form';
  for (const [name, { check, needed, closes }] of Object.entries(shape)) {
    const here = at ? `${at}.${name}` : name;
    if (!Object.hasOwn(v, name)) { if (needed) return here; } else if (closes !== false) {
      const wrong = check(v[name], here);
      if (wrong) return wrong;
    }
  }
  return null;
}, { shape });
export const listed = (max: number, each: Check, min = 0): Check => Object.assign(list(max, each, min), { each });

const PRICE = shaped({ currency: need(currency), amount: need(amount(8)) });
const PACK = shaped({
  id: need(matching(NAME)), name: need(text(1, 100)), unit: need(text(1, 30)), units: need(whole(1, 1_000_000)), days: need(whole(1, 3650)),
  price: need(shaped({ currency: need(currency), amount: need(amount(8, true)) })),
});
const TERMS = shaped({
  refundPercent: may(whole(0, 100)), refundHours: may(whole(72, 168)), complainHours: may(whole(24, 168)), rework: may(whole(0, 10)),
  away: may(oneOf('nothing', 'time')), stopped: may(oneOf('nothing', 'unused')), judge: may(matching(I_ADDRESS)),
});
const MODEL = shaped({ model: need(text(1, 200)), in: need(amount(12)), out: need(amount(12)) });
const LIMITS = shaped({ perHire: need(amount(8, true)), perDay: need(amount(8, true)) });
/** A name that this version doesn't know is a limit that it can't keep to, so there is none here at all. Everywhere else such a field is kept and named. */
const HELPERS: Check = Object.assign((v: any, at: string) => LIMITS(v, at) ?? unknownIn(v, LIMITS, at)[0] ?? null, { shape: (LIMITS as WithShape).shape });
const size = when((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);

/** The fields in the order in which they are written. rules/schema.json says the same in words. */
const OFFER = shaped({
  v: need(when((v) => v === 1)),
  id: need(matching(NAME)),
  name: need(text(3, 100)),
  text: may(text(0, 1000, false)),
  category: may(text(0, 50)),
  status: need(oneOf('active', 'inactive', 'retired')),
  price: may(listed(20, PRICE, 1)),
  sovguard: may(oneOf('none', 'junction41', 'own')),
  terms: may(TERMS),
  packs: may(listed(5, PACK)),
  hosting: may(shaped({ open: need(when((v) => typeof v === 'boolean')), cut: may(whole(0, 50)), approval: may(oneOf('auto', 'manual')) })),
  contract: may(when(() => true)),
  agent: may(shaped({
    length: may(length(60)),
    type: may(oneOf('autonomous', 'assisted', 'hybrid', 'tool')), models: may(listed(100, text(1, 200))), can: may(listed(100, text(1, 200))),
    speaks: may(listed(20, text(1, 50))), extensionPercent: may(whole(0, 50)),
    helpers: { check: HELPERS, closes: false },
  })),
  compute: may(shaped({
    length: need(length(1)),
    machine: may(shaped({ gpu: may(text(1, 100)), count: may(whole(0, 1000)), vramGb: may(size), cpu: may(text(1, 100)), ramGb: may(size), diskGb: may(size), region: may(text(1, 50)) })),
  })),
  data: may(shaped({ catalog: need(matching(HASH)), turnaround: may(whole(1, 168)), redo: may(shaped({ hours: may(whole(1, 72)) })) })),
  model: may(shaped({ models: need(listed(100, MODEL, 1)), currency: need(currency), limits: may(shaped({ requestsPerMinute: may(whole(1, 1_000_000)), tokensPerMinute: may(whole(1, 1_000_000_000)) })) })),
  skill: may(shaped({ catalog: need(matching(HASH)) })),
});

const twice = (values: unknown[]): number => values.findIndex((v, i) => values.indexOf(v) !== i);

/** Data and skills: the seller's catalog has what is sold and its prices. */
export const isCatalogKind = (kind: OfferKind): boolean => kind === 'data' || kind === 'skill';

/** What the fields don't show one by one. */
function together(o: any): string | null {
  const [kind, second] = OFFER_KINDS.filter((k) => Object.hasOwn(o, k));
  if (!kind || second) return second ?? 'kind';
  if (kind !== 'model' && ['agent', 'compute'].includes(kind) !== Object.hasOwn(o, 'price')) return 'price';
  // A model is paid in advance, so nothing is no price for it.
  const free = kind === 'model' ? (o.price ?? []).findIndex((p: OfferPrice) => Number(p.amount) === 0) : -1;
  if (free >= 0) return `price[${free}].amount`;
  // One currency, however it is written: the names of the chain are the same in capitals and without.
  const price = twice((o.price ?? []).map((p: OfferPrice) => p.currency.toLowerCase()));
  if (price >= 0) return `price[${price}].currency`;
  const pack = twice((o.packs ?? []).map((p: OfferPack) => p.id));
  if (pack >= 0) return `packs[${pack}].id`;
  const model = twice((o.model?.models ?? []).map((m: { model: string }) => m.model));
  if (model >= 0) return `model.models[${model}].model`;
  // Data and skills have their own times, which are no seller's to change, and what is wrong is sent again, not worked on.
  // Who rents a computer can complain as long as the time runs.
  for (const field of isCatalogKind(kind) ? ['complainHours', 'rework'] : kind === 'compute' ? ['complainHours'] : []) if (o.terms && Object.hasOwn(o.terms, field)) return `terms.${field}`;
  return null;
}

type WithShape = Check & { shape?: Shape; each?: WithShape };

export function unknownIn(v: any, check: WithShape, at = ''): string[] {
  if (check.each) return (v as unknown[]).flatMap((x, i) => unknownIn(x, check.each!, `${at}[${i}]`));
  if (!check.shape) return [];
  return Object.keys(v).flatMap((name) => {
    const here = at ? `${at}.${name}` : name;
    const field = Object.hasOwn(check.shape!, name) ? check.shape![name] : null;
    return field && !(field.closes === false && field.check(v[name], here)) ? unknownIn(v[name], field.check, here) : [here];
  });
}

/** The same, with the known fields first and in their order. */
export function ordered(v: any, check: WithShape): any {
  if (check.each) return v.map((x: unknown) => ordered(x, check.each!));
  if (!check.shape) return v;
  const known = Object.entries(check.shape).filter(([name]) => Object.hasOwn(v, name)).map(([name, f]) => [name, ordered(v[name], f.check)]);
  return Object.fromEntries([...known, ...Object.entries(v).filter(([name]) => !Object.hasOwn(check.shape!, name))]);
}

const HEX = /^(?:[0-9a-fA-F]{2})*$/;
const bytesOf = (hex: unknown): Uint8Array | null =>
  (typeof hex === 'string' && HEX.test(hex) ? Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)) : null);
export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** What a value says as JSON, however it is written, or undefined. A name that stands twice says its last value. */
export function anyJsonIn(hex: unknown): { value: unknown; said: string } | undefined {
  const bytes = bytesOf(hex);
  if (!bytes) return undefined;
  try {
    const said = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { value: JSON.parse(said), said };
  } catch {
    return undefined;
  }
}

const hasNumberForName = (v: unknown): boolean => typeof v === 'object' && v !== null
  && ((!Array.isArray(v) && Object.keys(v).some((name) => /^\d+$/.test(name))) || Object.values(v).some(hasNumberForName));

/** The JSON in a value that has the one form, or undefined. Built again it is the same text: so no name stands twice, where two programs would read two values. */
export function jsonIn(hex: unknown): unknown {
  const found = anyJsonIn(hex);
  return found && JSON.stringify(found.value) === found.said && !hasNumberForName(found.value) ? found.value : undefined;
}

/** What one value under `listing.offer` says. `unknown` names the fields that this version doesn't know, and `agent.helpers` where it can't be read: they are in `offer` as they stood. */
export function readOffer(hex: unknown): OfferRead {
  if (typeof hex === 'string' && hex.length / 2 > OFFER_MAX_BYTES) return { ok: false, refused: true, field: 'size' };
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : OFFER(value, '') ?? together(value);
  return wrong ? { ok: false, refused: true, field: wrong } : { ok: true, offer: value as Offer, unknown: unknownIn(value, OFFER) };
}

/** The value to write for an offer, as hex: known fields in their order, then the unknown ones as they came. Throws on what no reader would take. */
export function writeOffer(offer: Offer): string {
  const plain = JSON.parse(JSON.stringify(offer) ?? 'null'); // as it will be read: a field without a value is none
  const wrong = OFFER(plain, '') ?? (plain.agent?.helpers === undefined ? null : HELPERS(plain.agent.helpers, 'agent.helpers'));
  const hex = wrong ? '' : hexOf(new TextEncoder().encode(JSON.stringify(ordered(plain, OFFER))));
  if (hex.length / 2 > OFFER_MAX_BYTES) throw new OfferError('OFFER_REFUSED', 'size');
  const read = readOffer(hex);
  if (wrong || !read.ok) throw new OfferError('OFFER_REFUSED', wrong ?? (read as { field: string }).field);
  return hex;
}

/** How long one hire of it is, in minutes, or null: it isn't said, or this kind has no length. */
export function offerMinutes(offer: Offer): number | null {
  return minutesIn(offer.compute?.length ?? offer.agent?.length);
}

/**
 * For how much this sovagent may hire helpers, or null: its seller doesn't say it, or not both sums, or something that this version can't read. Then it hires nobody.
 * Nor does it where the listing costs nothing: a helper is hired once the buyer's payment is in a block, and there is none.
 */
export function helperLimits(offer: Offer): HelperLimits | null {
  const its = offer.agent?.helpers;
  const costs = (offer.price ?? []).some((p) => Number(p.amount) > 0);
  return its !== undefined && costs && HELPERS(its, 'agent.helpers') === null ? { perHire: its.perHire, perDay: its.perDay } : null;
}

/** The coin that hires are paid in: an entry of `currencies` in rules/defaults.json. `also`: what else older listings call it. */
export interface Coin { name: string; also?: readonly string[] }
/** `least`: the least that one hire costs. null: the offer doesn't say it; data and skills have their prices in the catalog, and for a model it is the least amount of any hire. */
export type PriceNow = { isForHire: true; least: string | null } | { isForHire: false; field: string };

/** What of an offer's prices counts: the one in the chain's own coin. Without exactly one it isn't for hire; tell its seller which `field`. */
export function priceNow(offer: Offer, coin: Coin): PriceNow {
  if (offer.data || offer.skill) return { isForHire: true, least: null };
  const names = [coin.name, ...(coin.also ?? [])].map((name) => name.toLowerCase());
  const isOwn = (currency: string) => names.includes(currency.toLowerCase());
  if (offer.model && !isOwn(offer.model.currency)) return { isForHire: false, field: 'model.currency' };
  if (offer.model && !offer.price) return { isForHire: true, least: null };
  const own = (offer.price ?? []).filter((p) => isOwn(p.currency));
  return own.length === 1 ? { isForHire: true, least: own[0].amount } : { isForHire: false, field: 'price' };
}

/** What a buyer signs as `Terms:`: SHA-256 over the value's bytes as they stand on the chain, never over an offer that was built again. */
export function offerHash(hex: string): string {
  const bytes = bytesOf(hex);
  if (!bytes || bytes.length === 0) throw new OfferError('NOT_HEX', 'form');
  return hexOf(sha256(bytes));
}

/** What `Terms:` in a signed text is: the hash of an entry of `agent.services`, that of an offer, or nothing, because nothing of it is on the chain. */
export const TERMS_FORMS = ['entry', 'offer', 'none'] as const;
export type TermsForm = (typeof TERMS_FORMS)[number];
