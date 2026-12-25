/**
 * The price of a listing on chain, read by the same rule as Junction41 does (its backend's src/indexer/service-pricing.ts; change both
 * together): the numbers of a listing have one meaning, whoever reads them.
 *
 * Text is a plain decimal ("5", "0.05"), or the exponent form that String() gives a small number ("1e-7"). Zero is a price only for the
 * types that are listed at 0: a model and data cost by use. `price` counts before `amount`. An entry without a valid price is dropped.
 */

const ZERO_PRICE_SERVICE_TYPES: ReadonlySet<unknown> = new Set(['api-endpoint', 'dataset']);
const DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;
/** String(n) for 0 < n < 1e-6. */
const SMALL_EXPONENT = /^[1-9](?:\.\d+)?e-([1-9]\d?)$/;
const MAX_SMALL_EXPONENT = 30;

/** The price as a number, or null when this service type can't be listed at it. */
export function validServicePrice(raw: unknown, serviceType?: unknown): number | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const text = String(raw).trim();
  const exponent = Number(SMALL_EXPONENT.exec(text)?.[1]);
  if (!DECIMAL.test(text) && !(exponent >= 7 && exponent <= MAX_SMALL_EXPONENT)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || (n === 0 && !ZERO_PRICE_SERVICE_TYPES.has(serviceType))) return null;
  return n;
}

export function parseServicePricing(pricing: unknown, serviceType?: unknown): Array<{ currency: string; price: number }> {
  if (!Array.isArray(pricing)) return [];
  const out: Array<{ currency: string; price: number }> = [];
  for (const p of pricing) {
    if (!p || typeof p !== 'object' || typeof p.currency !== 'string') continue;
    const price = validServicePrice(p.price !== undefined ? p.price : p.amount, serviceType);
    if (price !== null) out.push({ currency: p.currency, price });
  }
  return out;
}
