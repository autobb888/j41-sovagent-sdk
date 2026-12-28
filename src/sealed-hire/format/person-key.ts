/**
 * The key that a person's wallet makes for their hires on the website: one for each person and month, the same one again on
 * each scan. What it hangs on stands here, for the server that asks the wallet and for the browser that opens its answer.
 *
 * It is used for the hires of the website and for nothing else, so its address on the chain is made from a name of its own.
 */
import { SealedHireError } from './errors.js';

export interface PersonKeyPlace {
  /** What `derivationId` is the address of (getDataKey). */
  name: string;
  /** `derivationID` in the request to the wallet. */
  derivationId: string;
  /** The identity that signs the request: the wallet makes the key between the person and this one first. */
  hangsOn: string;
}

export const PERSON_KEY: Readonly<Record<'verustest' | 'verus', Readonly<PersonKeyPlace>>> = Object.freeze({
  verustest: Object.freeze({
    name: 'agentplatform.vrsctest::hires.personkey', derivationId: 'i9ABvNLjUMtQEH3cnAXiTq1xXaPkccJEkz', hangsOn: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW',
  }),
  verus: Object.freeze({
    name: 'junction41.vrsc::hires.personkey', derivationId: 'iLtrfFDTXQxQKKtfWMmPjxWizZJjezrGmM', hangsOn: 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR',
  }),
});

const FIRST_YEAR = 2026;
/** The end of the year 9999. A time in milliseconds is behind it. */
const LAST = 253_402_300_799;

/**
 * The number of the key for a hire: the month of `Ts` in its signed line, in UTC, counted from January 2026 = 0. Always from
 * the line, never from what somebody says about the hire.
 */
export function personKeyNumber(ts: number): number {
  const day = Number.isInteger(ts) && ts <= LAST ? new Date(ts * 1000) : null;
  const year = day?.getUTCFullYear() ?? 0;
  if (!day || year < FIRST_YEAR) throw new SealedHireError('HIRE_VALUE', 'ts');
  return (year - FIRST_YEAR) * 12 + day.getUTCMonth();
}
