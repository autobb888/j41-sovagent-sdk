/**
 * Prices. A price is text, such as "0.001": a multiple of 0.0001 and at least that much, with no zeros that could be left
 * out, so one price has one text. Sums are done in whole steps of 0.0001, as BigInt, because 64-bit floats lose the last
 * digits of a large sale.
 */

/** Up to 15 digits before the point: the largest sale, 20,000 rows at the highest price, costs 199999999999998. */
const AMOUNT = /^(0|[1-9]\d{0,14})(?:\.(\d{0,3}[1-9]))?$/;

/** 9999999999.9999: ten digits before the point. */
const HIGHEST_PRICE = 99999999999999n;

/** What isPrice asks for, in words. */
export const PRICE_FORM = 'a decimal text of 0.0001 to 9999999999.9999, in steps of 0.0001, with no extra zeros';

/** How many steps of 0.0001 an amount has. Null for 0, and for anything else that isn't an amount in its one form. */
export function units(text: unknown): bigint | null {
  const m = typeof text === 'string' ? AMOUNT.exec(text) : null;
  if (!m) return null;
  const n = BigInt(m[1]) * 10000n + BigInt((m[2] ?? '').padEnd(4, '0'));
  return n === 0n ? null : n;
}

/** The text of that many steps of 0.0001. */
export function priceText(units: bigint): string {
  if (units < 0n) throw new RangeError('An amount is not below zero.');
  const part = (units % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `${units / 10000n}${part && `.${part}`}`;
}

/** A price that a seller may ask, for a row or for the whole. */
export function isPrice(x: unknown): x is string {
  const n = units(x);
  return n !== null && n <= HIGHEST_PRICE;
}
