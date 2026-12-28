/**
 * What a listing asks in one currency. A listing can name several, and an amount in one says nothing about the price in another. Junction41
 * has the same rule, and the dispatcher; test/fixtures/listing-price-vectors.json is the same file everywhere. It runs in a browser too.
 */
import { validServicePrice } from '../onboarding/service-pricing.js';
import { readOffer } from '../offers/index.js';
import { hireAmount, type HireForm } from '../sealed-hire/format/fields.js';

/** The coin of the chain: what a listing without a currency is in. */
const COIN = 'VRSC';
const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface ListedPrices { price?: unknown; currency?: string | null; acceptedCurrencies?: unknown }
/**
 *   not-named  the listing doesn't name this currency
 *   unclear    it names it with several different prices, or with something that is no price. The same price twice is one price
 *   unset      0 in this currency, and a price in another: nobody filled it in. 0 is an answer only where all is 0
 */
export type PriceIn = { ok: true; price: number } | { ok: false; why: 'not-named' | 'unclear' | 'unset' };

/** VRSC and VRSCTEST are the coin of the chain, and a name has no case. */
function currencyKey(currency: unknown): string | null {
  const name = typeof currency === 'string' ? currency.trim().toLowerCase() : '';
  return name === 'vrsc' || name === 'vrsctest' ? 'the coin' : name || null;
}
/** A missing currency is never the same. */
export function sameCurrency(a: unknown, b: unknown): boolean {
  const its = currencyKey(a);
  return its !== null && its === currencyKey(b);
}

/** A plain decimal. Nothing there is 0, as nobody filled it in; anything else is no price: null. */
function readPrice(raw: unknown): number | null {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === 'string' ? !/^[0-9]+(\.[0-9]+)?$/.test(raw) : typeof raw !== 'number') return null;
  const price = Number(raw);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

/** Every price that a listing names. No list: its single price. 0 in the list never hides the single price. */
function statedPrices(listing: ListedPrices): Array<{ currency: string; price: number | null }> {
  const own = { currency: listing.currency || COIN, price: readPrice(listing.price) };
  const list = (Array.isArray(listing.acceptedCurrencies) ? listing.acceptedCurrencies : [])
    .filter((e) => isObject(e) && typeof e.currency === 'string' && e.currency)
    .map((e) => ({ currency: e.currency as string, price: readPrice(e.price) }));
  if (!list.length) return [own];
  return list.map((e) => (e.price === 0 && sameCurrency(e.currency, own.currency) ? { ...e, price: own.price } : e));
}

/** For a listing as Junction41 gives it: `price` and `currency` are only the first entry of its list. */
export function listingPriceIn(listing: ListedPrices, currency?: string | null): PriceIn {
  const stated = statedPrices(listing);
  const here = stated.filter((e) => sameCurrency(e.currency, currency || COIN));
  if (!here.length) return { ok: false, why: 'not-named' };
  const { price } = here[0];
  if (price === null || here.some((e) => e.price !== price)) return { ok: false, why: 'unclear' };
  if (price === 0 && (stated.some((e) => e.price !== 0) || readPrice(listing.price) !== 0)) return { ok: false, why: 'unset' };
  return { ok: true, price };
}

/** The same for a listing as its VerusID has it on the chain, where the list is `pricing`, with a `price` or an `amount`. */
export function chainPriceIn(entry: Record<string, unknown>, currency?: string | null): PriceIn {
  // What is no price at Junction41 is none here. 0 is left as it is: whether a listing can stand at it, its type decides.
  const priceOf = ({ price, amount }: Record<string, unknown>): unknown => {
    const raw = price !== undefined ? price : amount;
    return raw === undefined ? raw : validServicePrice(raw, 'dataset') ?? 'none';
  };
  const list = (Array.isArray(entry.pricing) ? entry.pricing : []).filter((e) => isObject(e) && typeof e.currency === 'string' && e.currency).map((e) => ({ currency: e.currency as string, price: priceOf(e) }));
  return listingPriceIn({ ...(list[0] ?? { currency: entry.currency as string, price: priceOf(entry) }), acceptedCurrencies: list }, currency);
}

/** The kinds of listing that aren't a sovagent's work. A word that nobody knows is work, as Junction41 reads it. */
const OTHER_KINDS: ReadonlySet<unknown> = new Set(['api-endpoint', 'gpu-rental', 'dataset']);

/**
 * What this text of a listing asks for one hire of a sovagent's work, as an amount in a line. Null when it isn't on, isn't work, or has no
 * clear price above nothing in this currency: then nobody can hire it. `value` as in ListingFacts.
 */
export function askedForWork({ form, value }: { form: HireForm; value: string | null }, currency: string): string | null {
  let entry: Record<string, unknown>;
  if (form === 'offer') {
    const read = readOffer(value);
    if (!read.ok || !read.offer.agent || read.offer.status !== 'active') return null;
    entry = { pricing: read.offer.price };
  } else {
    try { entry = JSON.parse(value ?? ''); } catch { return null; }
    if (!isObject(entry) || (entry.status ?? 'active') !== 'active' || OTHER_KINDS.has(entry.serviceType)) return null;
  }
  const asked = chainPriceIn(entry, currency);
  if (!asked.ok || asked.price === 0) return null;
  try { return hireAmount(asked.price); } catch { return null; }
}
