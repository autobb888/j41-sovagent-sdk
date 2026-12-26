/**
 * An offer: one listing as it stands on the chain under `listing.offer`, one value for each. The value is compact JSON as hex:
 * no spaces between, each name once, text as JSON.stringify writes it. The newest value of an `id` counts (add-up.ts).
 *
 * What isn't understood is refused, never guessed: an unknown value in a known field, or an unknown `status`, closes the offer.
 * An unknown field is kept and named, and nobody acts on it.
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

export interface Offer {
  v: 1;
  id: string;
  name: string;
  text?: string;
  category?: string;
  status: 'active' | 'inactive' | 'retired';
  /** What one hire costs: for `agent` and `compute`. */
  price?: OfferPrice[];
  sovguard?: 'none' | 'junction41' | 'own';
  terms?: OfferPromises;
  packs?: OfferPack[];
  hosting?: Record<string, unknown>;
  contract?: Record<string, unknown>;
  agent?: { hours?: number; type?: string; models?: string[]; can?: string[]; speaks?: string[]; extensionPercent?: number };
  compute?: { period: string; machine?: Record<string, unknown> };
  data?: { catalog: string; turnaround?: number; redo?: { hours?: number } };
  model?: { models: Array<{ model: string; in: string; out: string }>; currency: string; limits?: { requestsPerMinute?: number; tokensPerMinute?: number } };
  skill?: { catalog: string };
}

/** `field`: where it is, as in `terms.refundPercent` or `price[1].amount`; `form` when it is no compact JSON object at all. */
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

type Check = (value: any, at: string) => string | null;
interface Field { check: Check; needed?: boolean }
type Shape = Readonly<Record<string, Field>>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const when = (fits: (v: any) => boolean): Check => (v, at) => (fits(v) ? null : at);
const whole = (min: number, max: number) => when((v) => Number.isSafeInteger(v) && v >= min && v <= max);
const oneOf = (...words: string[]) => when((v) => words.includes(v));
const matching = (form: RegExp) => when((v) => typeof v === 'string' && form.test(v));
/** Characters as Junction41 counts them: an emoji is one. */
const text = (min: number, max: number, isLine = true) => when((v) => typeof v === 'string' && [...v].length >= min && [...v].length <= max
  && !(isLine ? /[\u0000-\u001f\u007f]/ : /\u0000/).test(v) && !/[\ud800-\udfff]/u.test(v));
const list = (max: number, each: Check, min = 0): Check => (v, at) => {
  if (!Array.isArray(v) || v.length < min || v.length > max) return at;
  for (let i = 0; i < v.length; i++) {
    const wrong = each(v[i], `${at}[${i}]`);
    if (wrong) return wrong;
  }
  return null;
};
const need = (check: Check): Field => ({ check, needed: true });
const may = (check: Check): Field => ({ check });
const anything = when(isObject);

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
const HASH = /^[0-9a-f]{64}$/;
const currency = matching(/^[\x21-\x7b\x7d\x7e]{1,20}$/);
/** Text, because a number can read differently in two programs. */
const amount = (decimals: number, isAboveZero = false) => when((v) => typeof v === 'string'
  && new RegExp(`^(?:0|[1-9]\\d{0,6})(?:\\.\\d{1,${decimals}})?$`).test(v) && Number(v) <= MAX_AMOUNT && !(isAboveZero && Number(v) === 0));
/** The minutes in `90m`, `4h` or `2d`, from an hour to seven days; null for anything else. */
export const periodMinutes = (period: unknown): number | null => {
  const m = typeof period === 'string' ? /^([1-9]\d{0,4})([mhd])$/.exec(period) : null;
  const minutes = m ? Number(m[1]) * { m: 1, h: 60, d: 1440 }[m[2] as 'm' | 'h' | 'd'] : 0;
  return minutes >= 60 && minutes <= 10080 ? minutes : null;
};

/** An object with these fields, in this order. What it has beside them is allowed, and named by unknownIn. */
const shaped = (shape: Shape): Check => Object.assign((v: any, at: string) => {
  if (!isObject(v)) return at || 'form';
  for (const [name, { check, needed }] of Object.entries(shape)) {
    const here = at ? `${at}.${name}` : name;
    if (!Object.hasOwn(v, name)) { if (needed) return here; } else {
      const wrong = check(v[name], here);
      if (wrong) return wrong;
    }
  }
  return null;
}, { shape });
const listed = (max: number, each: Check, min = 0): Check => Object.assign(list(max, each, min), { each });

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
  hosting: may(anything),
  contract: may(anything),
  agent: may(shaped({
    // A part of an hour is whole minutes: 1.5, or 1.6666666666666667 for 100 minutes.
    hours: may(when((v) => typeof v === 'number' && v >= 1 && v <= 168 && Math.abs(v * 60 - Math.round(v * 60)) < 1e-6)),
    type: may(oneOf('autonomous', 'assisted', 'hybrid', 'tool')), models: may(listed(100, text(1, 200))), can: may(listed(100, text(1, 200))),
    speaks: may(listed(20, text(1, 50))), extensionPercent: may(whole(0, 50)),
  })),
  compute: may(shaped({
    period: need(when((v) => periodMinutes(v) !== null)),
    machine: may(shaped({ gpu: may(text(1, 100)), count: may(whole(0, 1000)), vramGb: may(size), cpu: may(text(1, 100)), ramGb: may(size), diskGb: may(size), region: may(text(1, 50)) })),
  })),
  data: may(shaped({ catalog: need(matching(HASH)), turnaround: may(whole(1, 168)), redo: may(shaped({ hours: may(whole(1, 72)) })) })),
  model: may(shaped({ models: need(listed(100, MODEL, 1)), currency: need(currency), limits: may(shaped({ requestsPerMinute: may(whole(1, 1_000_000)), tokensPerMinute: may(whole(1, 1_000_000_000)) })) })),
  skill: may(shaped({ catalog: need(matching(HASH)) })),
});

const twice = (values: unknown[]): number => values.findIndex((v, i) => values.indexOf(v) !== i);

/** What the fields don't show one by one. */
function together(o: any): string | null {
  const [kind, second] = OFFER_KINDS.filter((k) => Object.hasOwn(o, k));
  if (!kind || second) return second ?? 'kind';
  if (['agent', 'compute'].includes(kind) !== Object.hasOwn(o, 'price')) return 'price';
  // One currency, however it is written: the names of the chain are the same in capitals and without.
  const price = twice((o.price ?? []).map((p: OfferPrice) => p.currency.toLowerCase()));
  if (price >= 0) return `price[${price}].currency`;
  const pack = twice((o.packs ?? []).map((p: OfferPack) => p.id));
  if (pack >= 0) return `packs[${pack}].id`;
  const model = twice((o.model?.models ?? []).map((m: { model: string }) => m.model));
  if (model >= 0) return `model.models[${model}].model`;
  // Data has its own times, which are no seller's to change, and wrong data is sent again, not worked on.
  if (kind === 'data') for (const field of ['complainHours', 'rework']) if (o.terms && Object.hasOwn(o.terms, field)) return `terms.${field}`;
  return null;
}

type WithShape = Check & { shape?: Shape; each?: WithShape };

function unknownIn(v: any, check: WithShape, at = ''): string[] {
  if (check.each) return (v as unknown[]).flatMap((x, i) => unknownIn(x, check.each!, `${at}[${i}]`));
  if (!check.shape) return [];
  return Object.keys(v).flatMap((name) => {
    const here = at ? `${at}.${name}` : name;
    const field = Object.hasOwn(check.shape!, name) ? check.shape![name] : null;
    return field ? unknownIn(v[name], field.check, here) : [here];
  });
}

/** The same, with the known fields first and in their order. */
function ordered(v: any, check: WithShape): any {
  if (check.each) return v.map((x: unknown) => ordered(x, check.each!));
  if (!check.shape) return v;
  const known = Object.entries(check.shape).filter(([name]) => Object.hasOwn(v, name)).map(([name, f]) => [name, ordered(v[name], f.check)]);
  return Object.fromEntries([...known, ...Object.entries(v).filter(([name]) => !Object.hasOwn(check.shape!, name))]);
}

const HEX = /^(?:[0-9a-fA-F]{2})*$/;
const bytesOf = (hex: unknown): Uint8Array | null =>
  (typeof hex === 'string' && HEX.test(hex) ? Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)) : null);
const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** The JSON in a value, or undefined. Built again it has to be the same text: so no name stands twice, where two programs would read two values. */
export function jsonIn(hex: unknown): unknown {
  const bytes = bytesOf(hex);
  if (!bytes || bytes.length > OFFER_MAX_BYTES) return undefined;
  try {
    const said = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const value: unknown = JSON.parse(said);
    return JSON.stringify(value) === said ? value : undefined;
  } catch {
    return undefined;
  }
}

/** What one value under `listing.offer` says. `unknown` names the fields that this version doesn't know: they are in `offer` as they stood. */
export function readOffer(hex: unknown): OfferRead {
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : OFFER(value, '') ?? together(value);
  return wrong ? { ok: false, refused: true, field: wrong } : { ok: true, offer: value as Offer, unknown: unknownIn(value, OFFER) };
}

/** The value to write for an offer, as hex: known fields in their order, then the unknown ones as they came. Throws on what no reader would take. */
export function writeOffer(offer: Offer): string {
  const plain = JSON.parse(JSON.stringify(offer) ?? 'null'); // as it will be read: a field without a value is none
  const wrong = OFFER(plain, '');
  const hex = wrong ? '' : hexOf(new TextEncoder().encode(JSON.stringify(ordered(plain, OFFER))));
  if (hex.length / 2 > OFFER_MAX_BYTES) throw new OfferError('OFFER_REFUSED', 'size');
  const read = readOffer(hex);
  if (wrong || !read.ok) throw new OfferError('OFFER_REFUSED', wrong ?? (read as { field: string }).field);
  return hex;
}

/** How long one hire of it is, in minutes, or null: it isn't said, or this kind has no length. */
export function offerMinutes(offer: Offer): number | null {
  if (offer.compute) return periodMinutes(offer.compute.period);
  return offer.agent?.hours === undefined ? null : Math.round(offer.agent.hours * 60);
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
