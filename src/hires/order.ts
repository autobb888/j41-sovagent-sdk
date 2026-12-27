/**
 * The steps around a new order (`J41-HIRE|v:1`): what Junction41 says that an order of a listing has to name, and what the seller's program
 * looks at before it takes one. Both are only held against what this program knows itself; the text is always built here.
 */
import { randomBytes } from 'node:crypto';
import { J41Error, type BrandCard, type RunBy } from '../client/index.js';
import { listingTermsHash } from '../sealed-hire/format/index.js';
import type { HiredListing } from '../sealed-hire/format/fields.js';
import { offerHash, readOffer } from '../offers/index.js';
import { buildHireV1, hireFee, hireRef, readHireV1, wordsHash, type HireV1 } from '../signing/hire-v1.js';
import { identitySigned, keysOfAnswer } from '../signing/identity-signed.js';

/** The word for `J41-HIRE|v:1` in the header X-J41-Reads, and in `reads` of a seller. */
export const READS_HIRE = 'hire-1';

/** What GET /v1/services/:id/order says of a listing. `value`: what `termsHash` is made of, the entry as text or the offer as hex; null for `none`. */
export interface OrderFacts extends HiredListing {
  seller: string;
  value: string | null;
  /** The address that is paid now. */
  payTo: string;
  currency: string;
  /** Whether Junction41's SovGuard reads what the seller gets: the seller says so on the listing. */
  sovguardToSeller: 'j41' | null;
  /** The new texts that the seller's program reads. */
  reads: string[];
  /** The brand that the seller belongs to; null without one, absent from an older J41. */
  brand?: BrandCard | null;
  /** Somebody runs the seller for its owner, who is the one that is paid. Show `says` before the order goes. Absent when it runs itself. */
  runBy?: RunBy;
}

const wrong = (what: string): J41Error => new J41Error(`What Junction41 says about this listing doesn't fit together: ${what}. Nothing was signed and nothing was ordered.`, 'ORDER_FACTS_WRONG', 502);

function nameIn(f: OrderFacts): { name: unknown; hash: string } | null {
  try {
    if (f.form === 'offer') {
      const read = readOffer(f.value);
      return read.ok ? { name: read.offer.id, hash: offerHash(f.value!) } : null;
    }
    const entry = JSON.parse(f.value ?? '');
    return { name: entry.name, hash: listingTermsHash(entry) };
  } catch {
    return null;
  }
}

/** The facts, if the hash is that of the value that came with it, and the value is the one of this listing. */
export function checkedOrderFacts(f: OrderFacts, seller: string): OrderFacts {
  if (f?.seller !== seller) throw wrong('it is another seller\'s');
  if (f.form === 'none') {
    if (f.termsHash !== null || f.value !== null) throw wrong('it is on no chain, and has a hash');
    return f;
  }
  const stands = nameIn(f);
  if (!stands || stands.name !== f.service) throw wrong('its text is another listing\'s');
  if (stands.hash !== f.termsHash) throw wrong('its hash is that of another text');
  return f;
}

/** The order for these facts, and its number. The number for the words is made here. `saleTermsHash`: when data is bought, the hash of the sale's terms. `bountyHash`: at the award of a bounty, the hash of its line. */
export function newOrder(p: { from: string; facts: OrderFacts; words: string; amount: number | string; currency?: string; payTo?: string; sovguardToBuyer: 'j41' | null; now: number; saleTermsHash?: string | null; bountyHash?: string | null }): { line: string; ref: string } {
  const { facts } = p;
  const hireNonce = randomBytes(32).toString('hex');
  const line = buildHireV1({
    from: p.from, to: facts.seller, service: facts.service, form: facts.form, termsHash: facts.termsHash, hireNonce, wordsHash: wordsHash(hireNonce, p.words),
    amount: p.amount, fee: hireFee(p.amount), currency: p.currency ?? facts.currency, payTo: p.payTo ?? facts.payTo, sovguardToBuyer: p.sovguardToBuyer, sovguardToSeller: facts.sovguardToSeller,
    saleTermsHash: p.saleTermsHash ?? null, bountyHash: p.bountyHash ?? null, ts: p.now,
  });
  return { line, ref: hireRef(line) };
}

/** What a job says of itself, as far as its order says the same. */
export interface OrderedJob { jobHash: string; buyerVerusId: string; description: string; currency: string; bountyId?: string | null; hire?: { text: string; signature: string; form?: string } }

/**
 * Whether this job is what the buyer signed: the text, its number, the words, both sides, and the buyer's signature with the keys of now.
 * Throws J41Error `HIRE_NOT_SIGNED` with what is wrong; then the seller doesn't take the hire.
 */
export async function checkedOrder(job: OrderedJob, seller: string, keysOf: (iAddress: string) => Promise<Parameters<typeof keysOfAnswer>[0]>, now = Math.floor(Date.now() / 1000)): Promise<HireV1> {
  const no = (what: string) => new J41Error(`This hire isn't what its buyer signed: ${what}. Don't take it.`, 'HIRE_NOT_SIGNED', 409);
  const { text = '', signature = '' } = job.hire ?? {};
  const line = readHireV1(text);
  if (line.to !== seller) throw no('the order is for another seller');
  if (line.from !== job.buyerVerusId) throw no('the order is of another buyer');
  if (hireRef(text) !== job.jobHash) throw no('the number is another one');
  if (wordsHash(line.hireNonce, job.description) !== line.wordsHash) throw no('the words are other ones');
  if (line.currency !== job.currency) throw no('the currency is another one');
  if (job.bountyId !== undefined && (job.bountyId === null) !== (line.bountyHash === null)) throw no(line.bountyHash === null ? 'it names no bounty, and the job is out of one' : 'it is for a bounty, and the job is out of none');
  const signed = identitySigned({ identity: { iaddress: line.from, keys: keysOfAnswer(await keysOf(line.from), line.from, now) }, text, signatures: signature, form: 'step', at: { now } });
  if (!signed.ok) throw no(`the signature isn't the buyer's (${signed.why})`);
  return line;
}
