/**
 * The receipt of a hire that is over, as it stands under `record.job` on the VerusID of its seller, and of its buyer if they took it: numbers
 * and no words. Junction41 signs SHA-256 of it as JSON in the form of RFC 8785, without `witness`, where that signature is.
 *
 * Version 1 is every receipt from before, and that of a hire whose order names no listing. Version 2 names the listing that held. Both stay
 * valid: which one it is stands in it, and nothing is added to a version that somebody signed already. Version 1 has the amount as a number, which
 * two programs can write in two ways; version 2 has it as text, in the form of an offer's price. Here it is text for both.
 */
import { valueText } from '../keys/index.js';
import { HASH, I_ADDRESS, amount, may, matching, need, shaped, text, unknownIn, when } from '../offers/form.js';
import { AccountError } from './form.js';

export interface JobReceipt {
  schemaVersion: 1 | 2;
  /** The number of the hire: hex of 32 or 64 signs, and of 16 in version 1 for a hire from a bounty before 7 August 2026. */
  jobHash: string;
  /** i-addresses. */
  buyerVerusId: string;
  sellerVerusId: string;
  serviceId: string | null;
  /** The price as text, as `0.5`, and its coin. */
  amount: string | null;
  currency: string | null;
  status: 'completed';
  /** As in 2026-06-23T12:00:00.000Z. */
  completedAt: string;
  /** Only in version 2: SHA-256 of what stood on the seller's VerusID for this listing, as the order names it (`Terms`; of an offer: offerHash). */
  offer?: string;
}
/** The same as it stands on the chain and is signed. */
export type SignedReceipt = Omit<JobReceipt, 'amount'> & { amount: number | string | null };
/** The signature of Junction41 beside it. */
export interface ReceiptWitness { schemaVersion: number; signedBy: string; signedByName: string; signature: string; signatureHeight: number | null; algorithm: string }
/** `signed`: what the signature covers, as it stands there. Give that one to verifyWitness, and never `receipt`. */
export type JobReceiptRead = { ok: true; receipt: JobReceipt; signed: SignedReceipt; witness: ReceiptWitness } | { ok: false; field: string };

const orNull = (fits: (v: any) => boolean) => when((v) => v === null || fits(v));
const word = (max: number) => (v: any) => text(1, max)(v, '') === null;
const PRICE = amount(8);
/** In version 1. From 1e21 on JSON has no plain number any more, and there is no such price. */
const PRICE_1 = when((v) => typeof v === 'number' && v >= 0 && v < 1e21);
const fields = (price: typeof PRICE, jobHash: RegExp) => ({
  jobHash: need(matching(jobHash)), buyerVerusId: need(matching(I_ADDRESS)), sellerVerusId: need(matching(I_ADDRESS)), serviceId: need(orNull(word(64))),
  amount: need(orNull((v) => price(v, '') === null)), currency: need(orNull(word(50))), status: need(when((v) => v === 'completed')),
  completedAt: need(matching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
});
const VERSIONS = {
  1: shaped({ schemaVersion: need(when((v) => v === 1)), ...fields(PRICE_1, /^(?:[0-9a-f]{16}|[0-9a-f]{32}|[0-9a-f]{64})$/) }),
  2: shaped({ schemaVersion: need(when((v) => v === 2)), ...fields(PRICE, /^(?:[0-9a-f]{32}|[0-9a-f]{64})$/), offer: need(matching(HASH)) }),
};
const WITNESS = shaped({
  schemaVersion: may(when(Number.isInteger)), signedBy: need(text(1, 100)), signedByName: may(text(0, 100)), signature: need(text(1, 4096)),
  signatureHeight: need(orNull((v) => Number.isInteger(v) && v > 0)), algorithm: need(text(1, 100)),
});

/** Where a receipt isn't as it has to be, or null. A field that nobody knows isn't in what Junction41 signs. */
function wrongIn(receipt: any): string | null {
  const version = receipt.schemaVersion;
  const check = version === 1 || version === 2 ? VERSIONS[version as 1 | 2] : null;
  return check ? check(receipt, '') ?? unknownIn(receipt, check)[0] ?? null : 'schemaVersion';
}

/** A number as text, down to the smallest part of a coin. JavaScript itself writes 0.0000001 as 1e-7. */
const asText = (n: number): string => n.toFixed(8).replace(/\.?0+$/, '');

/**
 * The receipt that Junction41 signs: version 2 with `offer`, else version 1. Its bytes are its JSON in the form of RFC 8785. The amount can be given as
 * text or as a number, whichever a database has: version 1 gets the number as it is, version 2 text.
 */
export function jobReceipt(facts: Omit<SignedReceipt, 'schemaVersion' | 'status'>): SignedReceipt {
  const { offer, amount: said, ...rest } = facts;
  if (typeof said === 'string' && PRICE(said, '') !== null) throw new AccountError('record.job', 'amount');
  const price = offer === undefined ? (typeof said === 'string' ? Number(said) : said) : typeof said === 'number' ? asText(said) : said;
  const receipt = { ...rest, amount: price, status: 'completed', ...(offer === undefined ? { schemaVersion: 1 } : { schemaVersion: 2, offer }) } as SignedReceipt;
  const wrong = wrongIn(receipt);
  if (wrong !== null) throw new AccountError('record.job', wrong || 'form');
  return receipt;
}

/**
 * One value under `record.job`. That it has the right form says nothing about whether it is true: hold `signed` and `witness`
 * against the keys of Junction41 (verifyWitness). A receipt without a signature is only the word of whoever wrote it, and is refused at `witness`.
 */
export function readJobReceipt(value: unknown): JobReceiptRead {
  let said: any;
  try { said = JSON.parse(valueText(value) ?? ''); } catch { return { ok: false, field: 'form' }; }
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return { ok: false, field: 'form' };
  const { witness, ...signed } = said;
  const wrong = wrongIn(signed) ?? WITNESS(witness, 'witness');
  if (wrong !== null) return { ok: false, field: wrong || 'form' };
  return { ok: true, receipt: { ...signed, amount: typeof signed.amount === 'number' ? asText(signed.amount) : signed.amount }, signed, witness };
}
