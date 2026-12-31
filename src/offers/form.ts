/**
 * An offer: one listing as it stands on the chain under `listing.offer`, one value for each. The value is compact JSON as hex:
 * exactly what JSON.stringify writes, each name once, and no name of digits alone at any depth, because JavaScript puts those in
 * front. A writer keeps to one order of the fields, a reader takes any. The newest value of an `id` counts (add-up.ts).
 *
 * What isn't understood is refused, never guessed: an unknown value in a known field, or an unknown `status`, closes the offer.
 * An unknown field is kept and named, and nobody acts on it. So is a wrong value in a field that came after the first release of offers (WRITTEN
 * below): programs from before know nothing of it and keep the listing open, so everybody does, and it counts as not there. Ask offerSays what
 * counts of those. Whoever writes one is told what is wrong (offerWrongAt), and nothing is written.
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
  /** `time` is read as before, and never written. */
  away?: 'nothing' | 'time';
  stopped?: 'nothing' | 'unused';
  /** The address of a VerusID. Read as before, and never written: nobody follows it. */
  judge?: string;
  /** How long a hire can stand still each time, how often, and what going on costs, in the chain's own coin. For `agent` and `compute`. Not there, or with any other name in it: it can't be paused. */
  pause?: { minutes: number; times: number; fee?: string };
  /** For `data` and `skill`: the hours for a second try. */
  redoHours?: number;
}

/** What a sovagent may spend on helpers, in the chain's own coin and with Junction41's fee. Only its seller says it: there is no sum of ours. */
export interface HelperLimits {
  /** For all helpers of one hire together. */
  perHire: string;
  /** For this listing in one day, over all its hires. A day goes from midnight to midnight by the clock of the computer that the seller's program runs on. */
  perDay: string;
}

/** What a seller says about the computer. `gpu`: the name as the driver says it. `vramGb`: of one card. `region`: the country, two capital letters. */
export interface Machine { gpu?: string; count?: number; vramGb?: number; cpu?: string; cores?: number; ramGb?: number; diskGb?: number; region?: string }

/** How much one buyer may use of a model. `atOnce`: calls at the same time. */
export interface ModelLimits { requestsPerMinute?: number; tokensPerMinute?: number; atOnce?: number; tokensPerAnswer?: number }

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
  /** Whom the seller doesn't take: a buyer whose incoming work Junction41's SovGuard reads. Not there: any buyer. */
  buyerSovguard?: 'not-junction41';
  terms?: OfferPromises;
  packs?: OfferPack[];
  /** Read as before, and never written. What comes in its place gets another name. */
  hosting?: { open: boolean; cut?: number; approval?: 'auto' | 'manual' };
  /** Never written either. Nobody reads it, so whatever stands there closes nothing. */
  contract?: unknown;
  /**
   * `length`: how long one hire is, in whole minutes, as `90m`. `tokens`: for how many tokens of work the price is; the seller's program keeps to
   * it. `speaks`: languages, as `en` or `pt-BR`. A wrong value can stand in `helpers`, `tokens` and `speaks` as it came: ask offerSays.
   */
  agent?: { length?: string; type?: string; models?: string[]; can?: string[]; speaks?: string[]; extensionPercent?: number; tokens?: number; helpers?: HelperLimits };
  /** `machine`: ask offerSays for what programs can compare. */
  compute?: { length: string; machine?: Machine & Record<string, unknown> };
  /** `redo`: the older name of `terms.redoHours`, which counts where both are there. writeOffer writes both, because programs with 2.26 know only this one. */
  data?: { catalog: string; turnaround?: number; redo?: { hours?: number } };
  /** `limits`: what the seller's program keeps to. What isn't there isn't promised. */
  model?: { models: Array<{ model: string; in: string; out: string }>; currency: string; limits?: ModelLimits };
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

// The checks from here to `amount`, `unknownIn`, `ordered`, `hexOf`, `readJson` and `writeJson` are for src/brands/, src/guests/ and src/account/ as well; index.ts doesn't give them out.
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
const loose = (check: Check): Field => ({ check, closes: false });
/** A list in which nothing stands twice. */
export const once = (check: Check): Check => Object.assign((v: any, at: string) => {
  const wrong = check(v, at);
  if (wrong) return wrong;
  const second = twice(v as unknown[]);
  return second < 0 ? null : `${at}[${second}]`;
}, check);
/** An address on the web, only https, without a name or password in it. */
export const HTTPS = when((v) => typeof v === 'string' && v.length <= 300 && /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](?::\d{1,5})?(?:[/?#][\x21-\x7e]*)?$/i.test(v));
/** A language as `en`, `pt-BR` or `zh-Hant`, always written the one way, so that programs can compare it. */
export const LANGUAGE = matching(/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/);

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
export const HASH = /^[0-9a-f]{64}$/;
/** A name, never an address and never with @: else one currency would have several. The addresses are in rules/defaults.json. */
const currency = when((v) => typeof v === 'string' && v.length <= 20 && !I_ADDRESS.test(v) && /^[^\s\\/:*?"<>|@.]+(?:\.[^\s\\/:*?"<>|@.]+)*$/.test(v) && /^[\x21-\x7e]+$/.test(v));
/** Text, because a number can read differently in two programs. */
export const amount = (decimals: number, isAboveZero = false) => when((v) => typeof v === 'string'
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
/** A name in it that this version doesn't know can narrow what it does know, so there is none of it here at all. Everywhere else such a field is kept and named. */
const only = (shape: WithShape): Check => Object.assign((v: any, at: string) => shape(v, at) ?? unknownIn(v, shape, at)[0] ?? null, { shape: shape.shape });
const PAUSE = only(shaped({ minutes: need(whole(1, LONGEST)), times: need(whole(1, 10)), fee: may(amount(8)) }));
const REDO = whole(1, 72);
const TERMS = shaped({
  refundPercent: may(whole(0, 100)), refundHours: may(whole(72, 168)), complainHours: may(whole(24, 168)), rework: may(whole(0, 10)),
  away: may(oneOf('nothing', 'time')), stopped: may(oneOf('nothing', 'unused')), judge: may(matching(I_ADDRESS)),
  pause: loose(PAUSE), redoHours: loose(REDO),
});
const MODEL = shaped({ model: need(text(1, 200)), in: need(amount(12)), out: need(amount(12)) });
const HELPERS = only(shaped({ perHire: need(amount(8, true)), perDay: need(amount(8, true)) }));
const size = when((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
const TOKENS = whole(1, 1_000_000_000_000);
const CORES = whole(1, 100_000);
const AT_ONCE = whole(1, 1_000_000);
const NOT_JUNCTION41 = oneOf('not-junction41');
/** A name in the one way that two programs can compare: nothing in front or behind it, and one blank between words. */
const NAMED: Check = (v, at) => text(1, 100)(v, at) ?? (v === v.trim().replace(/\s+/g, ' ') ? null : at);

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
  buyerSovguard: loose(NOT_JUNCTION41),
  terms: may(TERMS),
  packs: may(listed(5, PACK)),
  hosting: may(shaped({ open: need(when((v) => typeof v === 'boolean')), cut: may(whole(0, 50)), approval: may(oneOf('auto', 'manual')) })),
  contract: may(when(() => true)),
  agent: may(shaped({
    length: may(length(60)),
    type: may(oneOf('autonomous', 'assisted', 'hybrid', 'tool')), models: may(listed(100, text(1, 200))), can: may(listed(100, text(1, 200))),
    speaks: may(listed(20, text(1, 50))), extensionPercent: may(whole(0, 50)),
    tokens: loose(TOKENS), helpers: loose(HELPERS),
  })),
  compute: may(shaped({
    length: need(length(1)),
    machine: may(shaped({ gpu: may(text(1, 100)), count: may(whole(0, 1000)), vramGb: may(size), cpu: may(text(1, 100)), cores: loose(CORES), ramGb: may(size), diskGb: may(size), region: may(text(1, 50)) })),
  })),
  data: may(shaped({ catalog: need(matching(HASH)), turnaround: may(whole(1, 168)), redo: may(shaped({ hours: may(whole(1, 72)) })) })),
  model: may(shaped({ models: need(listed(100, MODEL, 1)), currency: need(currency), limits: may(shaped({ requestsPerMinute: may(whole(1, 1_000_000)), tokensPerMinute: may(whole(1, 1_000_000_000)), atOnce: loose(AT_ONCE), tokensPerAnswer: loose(TOKENS) })) })),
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

/**
 * What has to be right where an offer is written, beside what closes one: the fields that came later, and the narrower form of some that programs
 * compare. `for`: the kinds that have it, where it doesn't stand in the block of one.
 */
const WRITTEN: ReadonlyArray<[at: string, check: Check, isFor?: readonly OfferKind[]]> = [
  ['terms.pause', PAUSE, ['agent', 'compute']], ['terms.redoHours', REDO, ['data', 'skill']], ['buyerSovguard', NOT_JUNCTION41],
  ['agent.speaks', once(listed(20, LANGUAGE))], ['agent.tokens', TOKENS], ['agent.helpers', HELPERS],
  ['compute.machine.gpu', NAMED], ['compute.machine.vramGb', when((v) => v > 0)], ['compute.machine.cpu', NAMED], ['compute.machine.cores', CORES], ['compute.machine.region', matching(/^[A-Z]{2}$/)],
  ['model.limits.atOnce', AT_ONCE], ['model.limits.tokensPerAnswer', TOKENS],
];
/** Words that every reader knows in a strict form, and that nobody writes. What comes in their place gets a new name. */
const NEVER: ReadonlyArray<[at: string, isIt: (value: unknown) => boolean]> = [['hosting', () => true], ['contract', () => true], ['terms.judge', () => true], ['terms.away', (v) => v === 'time']];

const valueAt = (offer: unknown, at: string): any => at.split('.').reduce<any>((value, name) => (isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined), offer);
const kindIn = (offer: unknown) => OFFER_KINDS.find((kind) => isObject(offer) && Object.hasOwn(offer, kind))!;

/** What isn't right where an offer is to be written, as writeOffer would say it: the place, as in `terms.pause.minutes`, or null. */
export function offerWrongAt(offer: Offer): string | null {
  const plain = JSON.parse(JSON.stringify(offer) ?? 'null'); // as it will be read: a field without a value is none
  const wrong = OFFER(plain, '') ?? together(plain);
  if (wrong) return wrong;
  // One that ends is written whatever else it says: else nobody could end it, for a word that its seller never touched.
  if (plain.status === 'retired') return null;
  const never = NEVER.find(([at, isIt]) => { const value = valueAt(plain, at); return value !== undefined && isIt(value); });
  if (never) return never[0];
  for (const [at, check, isFor] of WRITTEN) {
    const value = valueAt(plain, at);
    const bad = value === undefined ? null : isFor && !isFor.includes(kindIn(plain)) ? at : check(value, at);
    if (bad) return bad;
  }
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

/** What a value says that is compact JSON as hex, or where it isn't as it has to be: `form` when it isn't that JSON, `size` when it is too long. */
export type JsonRead<T> = { ok: true; value: T; unknown: string[] } | { ok: false; field: string };

/** The one reader of such values for src/brands/ and src/account/. `more`: what no shape can say. */
export function readJson<T>(hex: unknown, check: Check, max: number, more?: (value: any) => string | null): JsonRead<T> {
  if (typeof hex === 'string' && hex.length / 2 > max) return { ok: false, field: 'size' };
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : check(value, '') ?? more?.(value);
  return wrong ? { ok: false, field: wrong === '' ? 'form' : wrong } : { ok: true, value: value as T, unknown: unknownIn(value, check) };
}

/** And their one writer: known fields in their order, then the unknown ones as they came. Throws what `refuse` gives on what `reads` wouldn't take. */
export function writeJson<T>(value: T, check: Check, reads: (hex: string) => JsonRead<T>, refuse: (field: string) => Error): string {
  const plain = JSON.parse(JSON.stringify(value) ?? 'null'); // as it will be read: a field without a value is none
  const wrong = check(plain, '');
  if (wrong !== null) throw refuse(wrong === '' ? 'form' : wrong);
  const hex = hexOf(new TextEncoder().encode(JSON.stringify(ordered(plain, check))));
  const said = reads(hex);
  if (!said.ok) throw refuse(said.field);
  return hex;
}

/** What one value under `listing.offer` says. `unknown` names the fields that this version doesn't know, and those whose value counts as not there: they are in `offer` as they stood. */
export function readOffer(hex: unknown): OfferRead {
  if (typeof hex === 'string' && hex.length / 2 > OFFER_MAX_BYTES) return { ok: false, refused: true, field: 'size' };
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : OFFER(value, '') ?? together(value);
  return wrong ? { ok: false, refused: true, field: wrong } : { ok: true, offer: value as Offer, unknown: unknownIn(value, OFFER) };
}

/** For data the time for a second try under both of its names, with the number that counts: a program with 2.26 reads only `data.redo.hours`, and would show Junction41's rule in its place. */
function withRedoHours(offer: any): any {
  const { redoHours } = offerSays(offer);
  if (!offer.data || redoHours === null) return offer;
  return { ...offer, terms: { ...offer.terms, redoHours }, data: { ...offer.data, redo: { ...offer.data.redo, hours: redoHours } } };
}

/**
 * The value to write for an offer, as hex: known fields in their order, then the unknown ones as they came. Throws on what no reader would take,
 * and on what counts as not there (offerWrongAt).
 */
export function writeOffer(offer: Offer): string {
  const wrong = offerWrongAt(offer);
  const plain = wrong ? null : withRedoHours(JSON.parse(JSON.stringify(offer)));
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

/** What counts of the fields of an offer in which a wrong value closes nothing. Null, or an empty list: the seller doesn't say it. */
export interface OfferSays {
  /** Null: the hire can't be paused, by either side. `fee`: what going on costs, in the chain's own coin; '0': nothing. */
  pause: { minutes: number; times: number; fee: string } | null;
  redoHours: number | null;
  /** For how many tokens of work the price is. Null: no number is promised, so none is shown. */
  tokens: number | null;
  speaks: string[];
  buyerSovguard: 'not-junction41' | null;
  /** Only what is in the form that programs compare. Nobody checks whether it is true. */
  machine: Machine | null;
  /** Null: no limit is promised (limitsLine). */
  limits: ModelLimits | null;
  helpers: HelperLimits | null;
}

const MACHINE = ['gpu', 'count', 'vramGb', 'cpu', 'cores', 'ramGb', 'diskGb', 'region'] as const;
const LIMIT_NAMES = ['requestsPerMinute', 'tokensPerMinute', 'atOnce', 'tokensPerAnswer'] as const;

/** Ask this for the fields that came after the first release of offers, and never the offer itself: a wrong value can stand there. */
export function offerSays(offer: Offer): OfferSays {
  const kind = kindIn(offer);
  /** The value at a place, if it is there and right. */
  const right = (at: string): any => {
    const value = valueAt(offer, at);
    const [, check, isFor] = WRITTEN.find(([name]) => name === at) ?? [];
    return value === undefined || (isFor && !isFor.includes(kind)) || check?.(value, at) ? undefined : value;
  };
  const some = <T extends object>(block: string, names: readonly string[]): T | null => {
    const found = names.map((name) => [name, right(`${block}.${name}`)]).filter(([, value]) => value !== undefined);
    return found.length > 0 ? Object.fromEntries(found) as T : null;
  };
  const pause = right('terms.pause');
  const spoken: unknown[] = Array.isArray(offer.agent?.speaks) ? offer.agent.speaks : [];
  return {
    pause: pause ? { minutes: pause.minutes, times: pause.times, fee: pause.fee ?? '0' } : null,
    redoHours: right('terms.redoHours') ?? (kind === 'data' ? offer.data?.redo?.hours : undefined) ?? null,
    tokens: right('agent.tokens') ?? null,
    speaks: [...new Set(spoken.filter((one) => LANGUAGE(one, '') === null))] as string[],
    buyerSovguard: right('buyerSovguard') ?? null,
    machine: some<Machine>('compute.machine', MACHINE),
    limits: some<ModelLimits>('model.limits', LIMIT_NAMES),
    helpers: helperLimits(offer),
  };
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
