/**
 * The receipt of a hire that is over, as it stands under `record.job` on the VerusID of its seller, and of its buyer if they took it: numbers
 * and no words. Junction41 signs SHA-256 of it as JSON in the form of RFC 8785, without `witness`, where that signature is.
 *
 * Version 1 is every receipt from before, and that of a hire whose order names no listing. Version 2 names the listing that held. Both stay
 * valid: which one it is stands in it, and nothing is added to a version that somebody signed already.
 */
import { valueText } from '../keys/index.js';
import { HASH, I_ADDRESS, may, matching, need, shaped, text, unknownIn, when } from '../offers/form.js';
import { AccountError } from './form.js';

export interface JobReceipt {
  schemaVersion: 1 | 2;
  /** The number of the hire. */
  jobHash: string;
  /** i-addresses. */
  buyerVerusId: string;
  sellerVerusId: string;
  serviceId: string | null;
  /** The price, and its coin. */
  amount: number | null;
  currency: string | null;
  status: 'completed';
  /** As in 2026-06-23T12:00:00.000Z. */
  completedAt: string;
  /** Only in version 2: SHA-256 of what stood on the seller's VerusID for this listing, as the order names it (`Terms`; of an offer: offerHash). */
  offer?: string;
}
/** The signature of Junction41 beside it. */
export interface ReceiptWitness { schemaVersion: number; signedBy: string; signedByName: string; signature: string; signatureHeight: number | null; algorithm: string }
export type JobReceiptRead = { ok: true; receipt: JobReceipt; witness: ReceiptWitness } | { ok: false; field: string };

const orNull = (fits: (v: any) => boolean) => when((v) => v === null || fits(v));
const word = (max: number) => (v: any) => text(1, max)(v, '') === null;
const FIELDS = {
  jobHash: need(matching(/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/)), buyerVerusId: need(matching(I_ADDRESS)), sellerVerusId: need(matching(I_ADDRESS)), serviceId: need(orNull(word(64))),
  amount: need(orNull((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)), currency: need(orNull(word(50))), status: need(when((v) => v === 'completed')),
  completedAt: need(matching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
};
const VERSIONS = {
  1: shaped({ schemaVersion: need(when((v) => v === 1)), ...FIELDS }),
  2: shaped({ schemaVersion: need(when((v) => v === 2)), ...FIELDS, offer: need(matching(HASH)) }),
};
const WITNESS = shaped({
  schemaVersion: may(when(Number.isInteger)), signedBy: need(text(1, 100)), signedByName: may(text(0, 100)), signature: need(text(1, 4096)),
  signatureHeight: need(orNull((v) => Number.isInteger(v) && v > 0)), algorithm: need(text(1, 100)),
});

/** Where a receipt isn't as it has to be, or null. A field that nobody knows isn't in what Junction41 signs. */
function wrongIn(receipt: any): string | null {
  const check = VERSIONS[receipt?.schemaVersion as 1 | 2];
  return check ? check(receipt, '') ?? unknownIn(receipt, check)[0] ?? null : 'schemaVersion';
}

/** The receipt that Junction41 signs: version 2 with `offer`, else version 1. Its bytes are its JSON in the form of RFC 8785. */
export function jobReceipt(facts: Omit<JobReceipt, 'schemaVersion' | 'status'>): JobReceipt {
  const { offer, ...rest } = facts;
  const receipt = { ...rest, status: 'completed', ...(offer === undefined ? { schemaVersion: 1 } : { schemaVersion: 2, offer }) } as JobReceipt;
  const wrong = wrongIn(receipt);
  if (wrong !== null) throw new AccountError('record.job', wrong || 'form');
  return receipt;
}

/**
 * One value under `record.job`, in two parts. That it has the right form says nothing about whether it is true: hold `receipt` and `witness`
 * against the keys of Junction41 (verifyWitness). A receipt without a signature is only the word of whoever wrote it, and is refused at `witness`.
 */
export function readJobReceipt(value: unknown): JobReceiptRead {
  let said: any;
  try { said = JSON.parse(valueText(value) ?? ''); } catch { return { ok: false, field: 'form' }; }
  if (typeof said !== 'object' || said === null || Array.isArray(said)) return { ok: false, field: 'form' };
  const { witness, ...receipt } = said;
  const wrong = wrongIn(receipt) ?? WITNESS(witness, 'witness');
  return wrong !== null ? { ok: false, field: wrong || 'form' } : { ok: true, receipt, witness };
}
