/**
 * Two columns that mean the same in every dataset: where a row comes from, and when it was seen. Both are optional.
 *
 * They count by name and type. A column that is called the same and has another type is a column like any other, and stays for
 * sale as it is. Whoever publishes a new edition checks the values of these two; Junction41 and the buyer check nothing more.
 */
import type { Field } from './question.js';

export const STANDARD_FIELDS = {
  source_url: { type: 'string', what: 'Where the row comes from: an address on the web.' },
  observed_at: { type: 'number', what: 'When it was seen: whole seconds since 1970.' },
} as const;

export type StandardField = keyof typeof STANDARD_FIELDS;

const LONGEST_URL = 2048;
const DAY_S = 86400;
const WEB = /^https?:\/\/[^\s/?#@\\]+(?:[/?#]\S*)?$/i;

export const isStandardField = (field: Field): boolean =>
  Object.prototype.hasOwnProperty.call(STANDARD_FIELDS, field.name) && STANDARD_FIELDS[field.name as StandardField].type === field.type;

/**
 * What is wrong with this value in one of the two columns, in words, or null. A row may leave the column out, or have null in it.
 * `now`: in seconds.
 */
export function standardFieldProblem(name: StandardField, value: unknown, now: number): string | null {
  if (value === undefined || value === null) return null;
  if (name === 'source_url') return typeof value === 'string' && value.length <= LONGEST_URL && WEB.test(value) ? null : `is no address on the web of at most ${LONGEST_URL} characters, like https://example.com/page`;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 'is no whole number of seconds since 1970';
  // Milliseconds, the usual slip, are a day thousands of years from now.
  return value <= now + DAY_S ? null : 'lies ahead of today. It is counted in seconds since 1970, not in milliseconds';
}

/** The first second of a day (YYYY-MM-DD, UTC), to ask for what is new since then: `observed_at` gte this. Null: there is no such day. */
export function firstSecondOf(day: string): number | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day ? at / 1000 : null;
}
