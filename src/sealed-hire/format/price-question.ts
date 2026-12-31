/**
 * The question for the price of some rows, and the seller's answer to it, as they look from outside. What stands in them, and how they are
 * sealed and opened: ../price-question.ts.
 *
 *   question   { packet, wrap }   both in the form of an order's. The packet has a number of its own in `hireNonce`
 *   answer     {"n","c"}          one line of JSON, in base64url. Every answer has the same length
 *
 * The same question is sent until there is an answer, so it is known by the hash of its packet.
 */
import { b64u, fixedB64u } from './bytes.js';
import { SealedHireError } from './errors.js';
import { NONCE_BYTES, parsePacket, readJson, TAG_BYTES, wireHash, WRAP_BYTES, type SealedPacket } from './packet.js';

/** What Junction41 passes on to the seller's program. */
export interface QuestionParts {
  packet: string;
  /** The key to the packet, sealed for the seller's intake key. */
  wrap: string;
}

/** An answer is filled up to so many bytes, so that a refusal has the length of a count. The tag comes on top. */
export const PRICE_ANSWER_BYTES = 256;

/** The parts of a question that has the right form. It needs no key and opens nothing. */
export function parseQuestion(parts: QuestionParts): { packet: SealedPacket; hash: string } {
  const { packet, wrap, ...more } = (typeof parts === 'object' && parts !== null ? parts : {}) as Record<string, unknown>;
  if (Object.keys(more).length > 0 || !fixedB64u(wrap, WRAP_BYTES)) throw new SealedHireError('HIRE_QUESTION_FORM');
  try {
    return { packet: parsePacket(packet as string), hash: wireHash(packet as string) };
  } catch {
    throw new SealedHireError('HIRE_QUESTION_FORM');
  }
}

/** For whoever passes a question on: `hash` is the one that it is known by, and `intakeKey` names the key of the seller that it is sealed for. */
export function checkQuestionParts(parts: QuestionParts): { hash: string; intakeKey: string } {
  const { packet, hash } = parseQuestion(parts);
  return { hash, intakeKey: packet.header.intakeKey };
}

export interface SealedPriceAnswer {
  nonce: Uint8Array;
  ct: Uint8Array;
}

export const encodePriceAnswer = ({ nonce, ct }: SealedPriceAnswer): string => `{"n":"${b64u(nonce)}","c":"${b64u(ct)}"}`;

/** Refuses whatever encodePriceAnswer wouldn't write in just this way. */
export function parsePriceAnswer(wire: string): SealedPriceAnswer {
  const o = readJson(wire);
  const nonce = fixedB64u(o?.n, NONCE_BYTES);
  const ct = fixedB64u(o?.c, PRICE_ANSWER_BYTES + TAG_BYTES);
  if (!nonce || !ct || encodePriceAnswer({ nonce, ct }) !== wire) throw new SealedHireError('HIRE_ANSWER_FORM');
  return { nonce, ct };
}
