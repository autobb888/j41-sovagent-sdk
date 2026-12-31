/**
 * The proof that a buyer sends with a complaint about data, so that somebody can check the data: beside the signed line of the dispute, and not
 * part of it.
 *
 *   saleKey    the viewing key of this one sale, 64 hex digits. It opens what was sealed for the address in the terms, and nothing else
 *   order      the text of the order with its proof (ShownOrder): the terms of the sale
 *   delivery   the message with the delivery and its proof (ShownFrame): its words are the manifest
 *
 * Whoever gets it can read the question and the data of this sale, and no other message. There are all three or none. Without them nobody checks the
 * data. Data that was sent a second time is only disputed with them.
 */
import { isHash } from './bytes.js';
import { SealedHireError } from './errors.js';
import { checkDeliverParts, verifyShown, type HireSigKeys, type ShownFrame, type ShownLine } from './frame.js';
import { readOrderText } from './order.js';
import { verifyShownOrder, WIRE_MAX, type ShownOrder } from './packet.js';

export interface SaleProof {
  saleKey: string;
  order: ShownOrder;
  delivery: ShownFrame;
}

/** The sale that somebody complains about. The caller has checked the signatures of both lines. */
export interface DisputedSale {
  /** The line of the hire. */
  line: string;
  /** The seller's J41-DELIVER of the delivery in dispute: of the second one, where the data was sent again. */
  deliver: string;
  /** Whether a complaint without a proof is refused: after a second delivery. */
  isNeeded: boolean;
  /** Whether this viewing key opens what is sealed to this address, both in hex: keyFitsAddress of src/sovdata. */
  fits(sealTo: string, saleKey: string): boolean;
}

export interface CheckedSaleProof {
  saleKey: string;
  /** The text of the order. */
  text: string;
  /**
   * The same as an object, or null where it is none. Whether these are good terms, sealedSaleTerms says, with the catalog. If they aren't, the data
   * can't be checked, and nobody is to blame.
   */
  terms: Record<string, unknown> | null;
  /** The message with the delivery. Whether its words are the manifest of this sale, readManifest says. */
  delivery: ShownLine;
}

const ADDRESS = /^[0-9a-f]{86}$/;

/** An object with exactly these fields; else null. */
function having<K extends string>(value: unknown, fields: readonly K[]): Record<K, unknown> | null {
  const isIt = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === fields.length && fields.every((f) => Object.hasOwn(value, f));
  return isIt ? value as Record<K, unknown> : null;
}

function texts<K extends string>(value: unknown, fields: readonly K[]): Record<K, string> | null {
  const given = having(value, fields);
  return given && fields.every((f) => typeof given[f] === 'string' && (given[f] as string).length <= WIRE_MAX) ? given as Record<K, string> : null;
}

function termsIn(text: string): Record<string, unknown> | null {
  try {
    return readOrderText('data', text);
  } catch {
    return null;
  }
}

/**
 * What a proof shows, or null where there is none and none is needed. Everything in it is held against the two signed lines, and the key against the
 * address in the terms. `proof` is whatever came.
 */
export function checkSaleProof(proof: unknown, { line, deliver, isNeeded, fits }: DisputedSale, hire: HireSigKeys): CheckedSaleProof | null {
  if ((proof === undefined || proof === null) && !isNeeded) return null;
  const all = having(proof, ['saleKey', 'order', 'delivery']);
  const order = texts(all?.order, ['text', 'kd']);
  const delivery = texts(all?.delivery, ['frame', 'kf', 'content']);
  if (!all || !order || !delivery || typeof all.saleKey !== 'string') throw new SealedHireError('HIRE_PROOF_NEEDED');
  const { saleKey } = all;

  const { ref, text } = verifyShownOrder(line, order);
  if (ref !== hire.ref) throw new SealedHireError('HIRE_LINE_OTHER_HIRE');
  // Before what it says: a manifest of the first delivery must not be held against the parts of the second.
  checkDeliverParts({ text: deliver, frame: delivery.frame }, hire);
  const said = verifyShown(delivery, hire);

  const terms = termsIn(text);
  const sealTo = terms?.sealTo;
  const isAddress = typeof sealTo === 'string' && ADDRESS.test(sealTo);
  if (!isHash(saleKey) || (isAddress && !fits(sealTo, saleKey))) throw new SealedHireError('HIRE_PROOF_KEY');
  return { saleKey, text, terms, delivery: said };
}
