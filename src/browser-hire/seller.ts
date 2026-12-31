/**
 * What the browser knows of a seller before anybody orders: their key for sealed orders, the listing with its price, and whom the money goes to.
 * Whatever of it isn't right is refused here, so there is nothing to order with. An order that Junction41 can read is never the way out.
 */
import { checkedOrderFacts, READS_HELPERS, READS_HIRE, READS_JOB_4, READS_ORDERS, type ListingFacts } from '../hires/facts.js';
import { checkIntakeKey, TAKES_SEALED_HIRES, type ServedBinding } from '../hires/intake.js';
import { askedFor, kindHired } from '../hires/price.js';
import type { SealPublicKey } from '../crypto/seal-v2/keys.js';
import type { NetworkName } from '../identity/signature-check.js';
import type { HireForm } from '../sealed-hire/format/fields.js';
import type { OrderKind } from '../sealed-hire/format/order.js';
import { helperLimits, readOffer, type HelperLimits } from '../offers/index.js';
import { hireFee } from '../signing/hire-v1.js';
import { keysOfAnswer } from '../signing/identity-signed.js';
import { BuyerHireError } from './errors.js';

/** The answer of GET /v1/identity/:id/keys. */
export type KeysAnswer = Parameters<typeof keysOfAnswer>[0];

export type SovguardOfSeller = 'off' | 'own' | 'j41';
const SOVGUARD: ReadonlyMap<string, SovguardOfSeller> = new Map([['sovguard-off', 'off'], ['sovguard-own', 'own'], ['sovguard-j41', 'j41']]);

export interface Seller {
  /** i-address. */
  seller: string;
  /** The listing's name, or the `id` of an offer. */
  service: string;
  /** What is hired, as the listing itself says it. */
  kind: OrderKind;
  form: HireForm;
  termsHash: string | null;
  /** What the listing asks for one hire, and the fee on top. Null for data and skills: each one has its own price in the catalog (readSale). */
  amount: string | null;
  fee: string | null;
  currency: string;
  /** Who is paid: the seller, a key of theirs, or `owner`. */
  payTo: string;
  /** The VerusID that somebody runs this seller for, when that one is paid. The person has to see it. */
  owner: string | null;
  /** Their program reads a line that says what its terms are made of. */
  readsForm: boolean;
  /** And one that names a bounty or allows helpers (`v:4`). Only for a sovagent's work. */
  readsMore: boolean;
  /** For how much it may hire helpers, where the buyer allows it. Null: its listing doesn't say it, or its program doesn't say that it can (`helpers-1`), so there is nothing to allow. */
  helpers: HelperLimits | null;
  intakeKey: SealPublicKey;
  /** For the next look at this seller: keep it. */
  seen: { epoch: number };
  /** Whose SovGuard reads what the seller gets, as they signed it. */
  sovguard: SovguardOfSeller;
  network: NetworkName;
  readAt: number;
}

/**
 * `binding` is the answer of GET /v1/keys/bindings/:owner or null, `keys` of GET /v1/identity/:id/keys, `order` of GET /v1/services/:id/order.
 * `seen` is what this gave for the seller last, or null. `isMarked`: the seller has the mark for sealed hires on the chain.
 */
export function readSeller(p: {
  network: NetworkName; seller: string; service: string; binding: ServedBinding | null; keys: KeysAnswer; order: ListingFacts; seen: { epoch: number } | null; isMarked: boolean; now: number;
}): Seller {
  const { network, seller, now, order } = p;
  const keys = keysOfAnswer(p.keys, seller, now);
  if (keys.iaddress !== seller || !keys.primaryAddresses.length) throw new BuyerHireError('SELLER_UNREAD');
  const key = checkIntakeKey({ seller, served: p.binding, keys, least: p.seen?.epoch ?? 0, network, now });
  if (!key.ok) {
    if (key.reason === 'revoked') throw new BuyerHireError('SELLER_REVOKED');
    if (key.reason === 'clock') throw new BuyerHireError('CLOCK_WRONG');
    // Not signed by them, or older than one that was seen before: somebody may have put another key in its place.
    if (key.reason === 'bad_signature' || key.reason === 'epoch_rollback') throw new BuyerHireError('SELLER_KEY_WRONG', key.reason);
    throw key.reason === 'no_binding' && !p.isMarked && !p.seen ? new BuyerHireError('SELLER_NOT_YET') : new BuyerHireError('SELLER_NOT_NOW', key.reason);
  }
  if (!key.caps.includes(TAKES_SEALED_HIRES)) throw p.isMarked ? new BuyerHireError('SELLER_NOT_NOW', TAKES_SEALED_HIRES) : new BuyerHireError('SELLER_NOT_YET');
  const said = key.caps.filter((c) => c.startsWith('sovguard-'));
  const sovguard = said.length === 1 ? SOVGUARD.get(said[0]) : undefined;
  if (!sovguard) throw new BuyerHireError('SELLER_NOT_NOW', 'sovguard');

  if (order?.service !== p.service) throw new BuyerHireError('ORDER_FACTS_WRONG');
  try { checkedOrderFacts(order, seller); } catch { throw new BuyerHireError('ORDER_FACTS_WRONG'); }
  const kind = order.form === 'none' ? null : kindHired(order, order.currency);
  const amount = kind === 'data' ? null : askedFor(order, order.currency)?.amount;
  if (!kind || amount === undefined) throw new BuyerHireError('SELLER_LISTING');

  const offer = order.form === 'offer' ? readOffer(order.value) : null;
  const reads = (word: string): boolean => Array.isArray(order.reads) && order.reads.includes(word);
  if (kind !== 'work' && !reads(READS_ORDERS[kind])) throw new BuyerHireError('SELLER_NOT_YET', READS_ORDERS[kind]);
  const readsMore = kind === 'work' && reads(READS_JOB_4);

  // Junction41 alone names the address. It counts only when it is the seller's own, or that of an owner whom the person is shown.
  const isKey = keys.minimumSignatures === 1 && keys.primaryAddresses.includes(order.payTo);
  const owner = order.runBy?.owner === order.payTo && order.payTo.startsWith('i') && order.payTo !== seller ? order.payTo : null;
  if (order.runBy ? !owner : order.payTo !== seller && !isKey) throw new BuyerHireError('PAY_NOBODY');
  return {
    seller, service: order.service, kind, form: order.form, termsHash: order.termsHash, amount, fee: amount && hireFee(amount), currency: order.currency, payTo: order.payTo, owner,
    readsForm: order.form === 'offer' || reads(READS_HIRE), readsMore, helpers: offer?.ok && readsMore && reads(READS_HELPERS) ? helperLimits(offer.offer) : null, intakeKey: key.pub, seen: { epoch: key.epoch }, sovguard, network, readAt: now,
  };
}
