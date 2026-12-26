/**
 * The order of a hire that Junction41 can read, from its new form on, and the seller's yes to it. Whoever signs one builds it here; a text
 * that somebody else built is never signed.
 *
 *   J41-HIRE|v:1|From:|To:|Svc:|Form:|Terms:|HireNonce:|Words:|Amt:|Fee:|PayTo:|SG-ToBuyer:|SG-ToSeller:|DataTerms:|Bounty:|Ts:
 *     |<the sentence on paying>                      signed by the buyer's VerusID
 *   J41-HIRE-ACCEPT|v:1|<hireRef>|Ts:                signed by the seller's VerusID
 *
 * It says all that counts for the hire: who hires whom, which listing on which terms, the price and the fee, the address that is paid, and
 * for each side whether a SovGuard of Junction41 reads what that side gets. What is ordered goes beside it, and `Words:` names it.
 *
 * The backend and the website hold byte-identical copies, made by scripts/export-hire-texts.mjs. So this file imports only
 * src/sealed-hire/format and @noble (with `.js` endings, which all builds accept), and uses nothing that only Node has.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { fromUtf8, hashOf, isHash, lp, sha256, toHex, utf8 } from '../sealed-hire/format/bytes.js';
import { SealedHireError } from '../sealed-hire/format/errors.js';
import {
  address, bad, halves, hash, hashOrNothing, hireFee as feeOf, joined, listingFields, ownMoney, PAY_FIRST, payAddress, readBack, readListing, readNothing, readSovguard, SENTENCE,
  sovguard, time, values, type HiredListing, type HireSovguard,
} from '../sealed-hire/format/fields.js';

const SENTENCES = {
  HIRE_VALUE: 'Nothing was made, because a value isn\'t as it has to be',
  HIRE_LINE: 'This isn\'t a signed text of a hire as it has to be. Update both programs, then let the other side do this step again',
  HIRE_LINE_VERSION: 'This signed text is of a version that this program doesn\'t know. Update the program',
} as const;
export type HireTextErrorCode = keyof typeof SENTENCES;

/** Why a text wasn't made or read. It names a field at most, never what stood in it. */
export class HireTextError extends Error {
  constructor(readonly code: HireTextErrorCode, readonly field?: string) {
    super(`${SENTENCES[code]}${field === undefined ? '' : ` (${field})`}.`);
    this.name = 'HireTextError';
  }
}

/** The fields are those of the sealed lines, so their refusals are said here for a hire that isn't sealed. */
export function ofHire<T>(work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw e instanceof SealedHireError && Object.hasOwn(SENTENCES, e.code) ? new HireTextError(e.code as HireTextErrorCode, e.field) : e;
  }
}

/** `service`, `form` and `termsHash`: which listing on which terms (HiredListing). */
export interface HireV1Facts extends HiredListing {
  /** i-addresses, never names. */
  from: string;
  to: string;
  /** 32 random bytes as hex, once for each hire. */
  hireNonce: string;
  /** wordsHash(hireNonce, what is ordered). */
  wordsHash: string;
  /** At most 8 decimals: a number with more is refused, not rounded. The fee is hireFee(amount). */
  amount: number | string;
  fee: number | string;
  /** The coin of the chain, by its name. */
  currency: string;
  /** The exact address that is paid to. */
  payTo: string;
  /** Said for each side, always: 'j41', or null for none. */
  sovguardToBuyer: HireSovguard;
  sovguardToSeller: HireSovguard;
  /** When data is bought, the hash of the terms of the sale, else null. */
  saleTermsHash: string | null;
  /** When it is the award of a bounty, the hash of the bounty's text, else null. */
  bountyHash: string | null;
  /** Unix time in seconds. */
  ts: number;
}

/** An order that was read: amounts as they stand in it. */
export interface HireV1 extends HireV1Facts {
  amount: string;
  fee: string;
}

const NAMES = ['From', 'To', 'Svc', 'Form', 'Terms', 'HireNonce', 'Words', 'Amt', 'Fee', 'PayTo', 'SG-ToBuyer', 'SG-ToSeller', 'DataTerms', 'Bounty', 'Ts'];

const build = (p: HireV1Facts): string => joined('J41-HIRE', 'v:1', [
  ['From', address('From', p.from)],
  ['To', address('To', p.to)],
  ...listingFields(p),
  ['HireNonce', hash('HireNonce', p.hireNonce)],
  ['Words', hash('Words', p.wordsHash)],
  ['Amt', ownMoney('Amt', p.amount, p.currency)],
  ['Fee', ownMoney('Fee', p.fee, p.currency)],
  ['PayTo', payAddress('PayTo', p.payTo)],
  ['SG-ToBuyer', sovguard('SG-ToBuyer', p.sovguardToBuyer)],
  ['SG-ToSeller', sovguard('SG-ToSeller', p.sovguardToSeller)],
  ['DataTerms', hashOrNothing('DataTerms', p.saleTermsHash)],
  ['Bounty', hashOrNothing('Bounty', p.bountyHash)],
  ['Ts', time('Ts', p.ts)],
], PAY_FIRST);

/** The order that the buyer signs. */
export const buildHireV1 = (p: HireV1Facts): string => ofHire(() => build(p));

/** Whether a text is an order of this kind, whatever its version. */
export const isHireV1 = (text: unknown): text is string => typeof text === 'string' && text.startsWith('J41-HIRE|');

/** What an order says. Throws HireTextError: HIRE_LINE with the field, or HIRE_LINE_VERSION. Who signed it is checked apart. */
export function readHireV1(text: string): HireV1 {
  return ofHire(() => {
    const v = values(text, 'J41-HIRE', 'v:1', [...NAMES, '']);
    const [amount, currency] = halves(v[7]);
    const [fee] = halves(v[8]);
    return readBack(text, {
      from: v[0], to: v[1], ...readListing(v[2], v[3], v[4]), hireNonce: v[5], wordsHash: v[6], amount, fee, currency, payTo: v[9],
      sovguardToBuyer: readSovguard(v[10]), sovguardToSeller: readSovguard(v[11]), saleTermsHash: readNothing(v[12]), bountyHash: readNothing(v[13]), ts: Number(v[14]),
    }, build, [...NAMES, SENTENCE]);
  });
}

/** The number of the hire, in every later text and in the review: SHA-256 of the whole order, 64 hex digits. */
export function hireRef(line: string): string {
  readHireV1(line);
  return hashOf(utf8(line));
}

/**
 * What names words in a text: HMAC-SHA256 with the 32 bytes of `key` over the words, under a mark of its own. The key of an order's words is
 * its HireNonce; of the words of a later step, the number of the hire. Whoever has only the hash and not the key can't try out short words.
 */
export function wordsHash(key: string, words: string): string {
  return ofHire(() => {
    if (!isHash(key)) return bad('HireNonce');
    const bytes = typeof words === 'string' ? utf8(words) : bad('Words');
    if (fromUtf8(bytes) !== words) return bad('Words'); // half of an emoji: another program would write other bytes for it
    return toHex(hmac(sha256, Uint8Array.from(key.match(/../g)!, (h) => parseInt(h, 16)), lp(utf8('j41/v1/words'), bytes)));
  });
}

/** Junction41's part of a price: 5 %, counted in satoshis, and a half satoshi is rounded up. */
export const hireFee = (amount: number | string): string => ofHire(() => feeOf(amount));

export interface HireAcceptV1 {
  /** hireRef of the order. */
  ref: string;
  ts: number;
}

const buildAccept = (p: HireAcceptV1): string => joined('J41-HIRE-ACCEPT', 'v:1', [['', hash('job', p.ref)], ['Ts', time('Ts', p.ts)]]);

/** What the seller signs when they take the hire. It names the order, and so all that stands in it. */
export const buildHireAcceptV1 = (p: HireAcceptV1): string => ofHire(() => buildAccept(p));
export function readHireAcceptV1(text: string): HireAcceptV1 {
  return ofHire(() => {
    const v = values(text, 'J41-HIRE-ACCEPT', 'v:1', ['', 'Ts']);
    return readBack(text, { ref: v[0], ts: Number(v[1]) }, buildAccept, ['job', 'Ts']);
  });
}
