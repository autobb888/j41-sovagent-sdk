/** What Junction41 says that an order of a listing has to name, held against the listing's own text. It runs in a browser too. */
import { J41Error } from '../client/error.js';
import { offerHash, readOffer } from '../offers/index.js';
import type { HiredListing } from '../sealed-hire/format/fields.js';
import { listingTermsHash } from '../sealed-hire/format/index.js';

/** The word for `J41-HIRE|v:1` in the header X-J41-Reads, and in `reads` of a seller. */
export const READS_HIRE = 'hire-1';
/** The word for `J41-JOB|v:4`, the sealed order that can name a bounty or allow helpers. */
export const READS_JOB_4 = 'job-4';
/** The word of a seller's program for a sovagent that can hire helpers: it knows the two sums of `agent.helpers`, and there is a wallet that pays. */
export const READS_HELPERS = 'helpers-1';
export { READS_ORDERS } from '../sealed-hire/format/order.js';

/** `value`: what `termsHash` is made of, the entry as text or the offer as hex; null for `none`. */
export interface ListingFacts extends HiredListing {
  seller: string;
  value: string | null;
  /** The address that is paid now. */
  payTo: string;
  currency: string;
  /** Whether Junction41's SovGuard reads what the seller gets: the seller says so on the listing. */
  sovguardToSeller: 'j41' | null;
  /** The new texts that the seller's program reads. */
  reads: string[];
  /** Somebody runs the seller for this owner, who is the one that is paid. */
  runBy?: { owner: string };
}

const wrong = (what: string): J41Error => new J41Error(`What Junction41 says about this listing doesn't fit together: ${what}. Nothing was signed and nothing was ordered.`, 'ORDER_FACTS_WRONG', 502);

function nameIn(f: ListingFacts): { name: unknown; hash: string } | null {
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
export function checkedOrderFacts<F extends ListingFacts>(f: F, seller: string): F {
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
