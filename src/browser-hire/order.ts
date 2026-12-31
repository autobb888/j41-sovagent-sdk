/**
 * The order: sealed for the seller with secrets out of the person's key, and the one line that the person signs on their phone. What the phone is
 * asked to sign is held against it before it is shown.
 */
import { awardFor, type AwardedBounty } from '../hires/bounty-line.js';
import { satsOf } from '../hires/view.js';
import { bad, hireAmount, type HireSovguard } from '../sealed-hire/format/fields.js';
import { buildHireLine, jobRef, parseHireLine } from '../sealed-hire/format/lines.js';
import type { HireParts } from '../sealed-hire/format/packet.js';
import { PERSON_KEY, personKeyNumber, personKeyPlace } from '../sealed-hire/format/person-key.js';
import type { RandomBytes } from '../sealed-hire/given.js';
import { computerOrder } from '../sealed-hire/extra-keys.js';
import { sealHirePacket, type BuyerSecrets } from '../sealed-hire/packet.js';
import { saleOrder } from '../sealed-hire/sale.js';
import { hireSecrets, type Derive } from '../sealed-hire/person-key.js';
import type { NetworkName } from '../identity/signature-check.js';
import { hireFee } from '../signing/hire-v1.js';
import { KEYS_MAX_AGE } from '../signing/identity-signed.js';
import { phoneLinesOfOrder, phoneLinesOfStep, type PhoneAbout } from '../signing/phone-lines.js';
import { reviewOfStep, type StepReview } from '../signing/review-line.js';
import { saleAmount, type SealedSaleTerms } from '../sovdata/terms.js';
import { BuyerHireError } from './errors.js';
import type { Sale } from './sale.js';
import type { Seller } from './seller.js';
import { readWalletRequest } from './wallet-request.js';

/** The body of a sealed order without its signature. Nothing in it is readable for Junction41 but the line. */
export type OrderBody = HireParts & { v: 2; line: string };

/**
 * `derive` is of the key with the number `keyNumber`. `from` is what readSeller gave just now. `amount`: more than the listing asks, else that.
 * `text`: the words of the buyer, whatever is hired. Beside them an order for a computer gets the key that opens it.
 * `deadline` and `now` in seconds. Both SovGuard values have to be given: null for `-`.
 *
 * `bounty`, in place of `text` and `amount`: this is the award of it to this seller, one order for each winner. Its words and its price are the order's.
 *
 * `helpers`: the seller may hire other sovagents for parts of the work, up to the sums in `from.helpers`. Only where the person said so.
 *
 * `sale`: what readSale gave just now, for data and skills and for nothing else. It says what is bought and what it costs, so there is no `text` and no `amount`.
 */
export async function makeOrder(p: {
  derive: Derive; keyNumber: number; buyer: string; from: Seller; text?: string; bounty?: AwardedBounty; sale?: Pick<Sale, 'terms' | 'record' | 'currency'>; amount?: number | string; helpers?: boolean; deadline?: number | null; sovguardToBuyer: HireSovguard; sovguardToSeller: HireSovguard; now: number; random?: RandomBytes;
}): Promise<{ ref: string; line: string; body: OrderBody }> {
  const { from: s, buyer, now } = p;
  if (personKeyNumber(now) !== p.keyNumber) throw new BuyerHireError('KEY_NUMBER_OTHER');
  if (!(now - s.readAt <= KEYS_MAX_AGE)) throw new BuyerHireError('SELLER_UNREAD');
  if (p.sovguardToSeller !== (s.sovguard === 'j41' ? 'j41' : null)) throw new BuyerHireError('SELLER_SOVGUARD');
  if (p.helpers !== undefined && (typeof p.helpers !== 'boolean' || (p.helpers && p.bounty))) bad('helpers');
  if (p.helpers && !s.helpers) throw new BuyerHireError('HELPERS_NOT_OFFERED');
  const award = p.bounty ? awardFor(p.bounty, { from: buyer, to: s.seller }) : null;
  if (award) {
    if (p.text !== undefined) bad('text');
    if (p.amount !== undefined) bad('amount');
    if (!s.readsMore) throw new BuyerHireError('SELLER_NO_BOUNTY');
    if (award.currency !== s.currency) throw new BuyerHireError('SELLER_PRICE', 'currency');
  }
  if ((s.kind === 'data') !== Boolean(p.sale)) throw new BuyerHireError('SALE_OTHER_LISTING');
  const { text, amount, currency } = p.sale ? orderOfSale(p.sale, p) : {
    text: award?.text ?? (s.kind === 'computer' ? computerOrder(p.text!) : p.text!), amount: award?.amount ?? (p.amount === undefined ? s.amount! : hireAmount(p.amount)), currency: s.currency,
  };
  if (s.amount !== null && satsOf(amount) < satsOf(s.amount)) throw new BuyerHireError('SELLER_PRICE');
  const { facts, send } = await sealHirePacket({ kind: s.kind, text, from: buyer, to: s.seller, intakeKey: s.intakeKey, random: p.random, secretsFor: (hireNonce) => hireSecrets(p.derive, { from: buyer, to: s.seller, hireNonce }) });
  const line = buildHireLine({
    from: buyer, to: s.seller, service: s.service, ...((s.readsForm || award) && { form: s.form }), ...(award && { bountyHash: award.bountyHash }), ...(p.helpers && { helpers: true }), termsHash: s.termsHash, ...facts, amount, fee: hireFee(amount), currency, payment: 'prepay', payTo: s.payTo,
    sovguardToBuyer: p.sovguardToBuyer, sovguardToSeller: p.sovguardToSeller, deadline: p.deadline ?? null, ts: now,
  });
  return { ref: jobRef(line), line, body: { v: 2, line, ...send } };
}

/** The terms are the whole order: what nobody would read beside them is refused, and not left out. */
function orderOfSale({ terms, record, currency }: Pick<Sale, 'terms' | 'record' | 'currency'>, p: { buyer: string; from: Seller; text?: string; bounty?: unknown; amount?: unknown }): { text: (secrets: BuyerSecrets) => Promise<string>; amount: string; currency: string } {
  for (const field of ['text', 'bounty', 'amount'] as const) if (p[field] !== undefined) bad(field);
  return { text: saleOrder(terms, record, { from: p.buyer, to: p.from.seller }), amount: hireAmount(saleAmount(terms as SealedSaleTerms)), currency };
}

/** The time that a text of a hire says it was made at. */
const timeOf = (text: string): number => Number(/\|Ts:(\d+)(?:\||$)/.exec(text)?.[1]);

const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((text, i) => text === b[i]);

/**
 * The wallet signs each line that it shows, on its own, so they have to be `lines` and no other: with a free one, whoever makes the request would hold
 * the person's signature under it. `all` is for tests.
 */
export function checkRequest(deeplink: string, texts: readonly string[], lines: string[], { network, person, all }: { network: NetworkName; person: string; all?: typeof PERSON_KEY }): { lines: string[] } {
  const wrong = (field: string) => new BuyerHireError('SIGN_REQUEST_WRONG', field);
  let is;
  try { is = readWalletRequest(deeplink); } catch { throw wrong('request'); }
  if (is.network !== network) throw wrong('network');
  if (is.signer !== personKeyPlace(network, personKeyNumber(timeOf(texts[0])), all).hangsOn) throw wrong('signer');
  if (is.person !== person) throw wrong('person');
  const [one, other] = is.toSign;
  if (!one || other || is.keys.length) throw wrong('request');
  if (!isSame(one.texts, texts)) throw wrong('text');
  if (!isSame(one.lines, lines)) throw wrong('lines');
  return { lines };
}

/**
 * Whether the request in this link asks the buyer to sign this order's line, and nothing else. Throws where it doesn't. `lines` is what the phone
 * shows beside it: what phoneLinesOfOrder makes of the line and of `about`, which is what the page itself shows of the two (their names, who runs the seller, the
 * warnings). So a phone can't show another name or leave a warning out.
 */
export const checkOrderRequest = (deeplink: string, line: string, network: NetworkName, about: PhoneAbout): { lines: string[] } => checkRequest(deeplink, [line], phoneLinesOfOrder(line, network, about), { network, person: parseHireLine(line).from });
/** The same for the text of a later step. `line` is the order of the hire. `review`: the page sends this one along with the yes to the work, so the phone signs its text too, and no other. */
export const checkStepRequest = (deeplink: string, text: string, line: string, network: NetworkName, about: PhoneAbout, review?: StepReview): { lines: string[] } =>
  checkRequest(deeplink, review === undefined ? [text] : [text, reviewOfStep(text, line, review)], phoneLinesOfStep(text, line, network, about, review), { network, person: parseHireLine(line).from });
