/**
 * The key that a person's wallet makes for their hires on the website: one for each person and month, the same one again on
 * each scan. What it hangs on stands here, for the server that asks the wallet and for the browser that opens its answer.
 *
 * It is used for the hires of the website and for nothing else, so its address on the chain is made from a name of its own.
 */
import { SealedHireError } from './errors.js';

export interface PersonKeyPlace {
  /** It counts from the key with this number on (personKeyNumber), until the next entry's. */
  from: number;
  /** What `derivationId` is the address of (getDataKey). */
  name: string;
  /** `derivationID` in the request to the wallet. */
  derivationId: string;
  /**
   * The identity that signs the request: the wallet makes the key between the person and this one first. It has to stay able to sign as long as a
   * hire of its months is open, or nobody can open that hire on the website again.
   */
  hangsOn: string;
}

/**
 * Oldest first. Whoever has to change an identity or a name adds an entry for the months to come. The entries that are there stay as they are: other
 * values give other keys, and the hires of those months don't open with them.
 */
export const PERSON_KEY: Readonly<Record<'verustest' | 'verus', ReadonlyArray<Readonly<PersonKeyPlace>>>> = Object.freeze({
  verustest: Object.freeze([Object.freeze({
    from: 0, name: 'agentplatform.vrsctest::hires.personkey', derivationId: 'i9ABvNLjUMtQEH3cnAXiTq1xXaPkccJEkz', hangsOn: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW',
  })]),
  verus: Object.freeze([Object.freeze({
    from: 0, name: 'junction41.vrsc::hires.personkey', derivationId: 'iLtrfFDTXQxQKKtfWMmPjxWizZJjezrGmM', hangsOn: 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR',
  })]),
});

/** What the key with this number hangs on. `all` is for tests. */
export function personKeyPlace(network: 'verustest' | 'verus', number: number, all: typeof PERSON_KEY = PERSON_KEY): Readonly<PersonKeyPlace> {
  if (!Object.hasOwn(all, network)) throw new SealedHireError('HIRE_VALUE', 'network');
  const place = Number.isInteger(number) ? all[network].filter((p) => p.from <= number).at(-1) : undefined;
  if (!place) throw new SealedHireError('HIRE_VALUE', 'number');
  return place;
}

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
