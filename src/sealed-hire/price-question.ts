/**
 * What do these rows cost? The buyer's program asks the seller's, and Junction41 passes both on without being able to read them.
 *
 *   key of the question = HKDF(kHire, "j41/v2/question", hireNonce)              {"dataset","edition","question","v":1}
 *   key of the answer   = HKDF(kHire, "j41/v2/answer", hash of the packet)       {"bytes","editionSha256","rows"} or {"code"}
 *
 * kHire is made for one question, and is never that of a hire. It is sealed for the seller's intake key as that of an order is, but for another
 * purpose, so neither passes for the other. The seller isn't told who asks. Only who can open the question can answer it, so Junction41 can hold
 * an answer back, and not change it.
 *
 * What Junction41 does see: who asks which seller, when, and which of four sizes the question has. Once the buyer orders, it sees what was paid and
 * how large the delivery is, and from those, what was bought can often be narrowed down.
 *
 * The whole of a dataset and a skill need no question: their price and size stand in the catalog.
 */
import type { SealKeyPair, SealPublicKey } from '../crypto/seal-v2/keys';
import { SealError } from '../crypto/seal-v2/errors';
import { aeadOpen, hkdf32, unpad } from '../crypto/seal-v2/primitives';
import { unwrapSecret, wrapSecret, type WrapContext } from '../crypto/seal-v2/wrap';
import { decodeWrap, encodeWrap } from '../contracts/wire';
import type { CatalogDataset } from '../sovdata/catalog.js';
import { MAX_SALE_BYTES, MAX_SALE_ROWS, type Question } from '../sovdata/question.js';
import { fromUtf8, isHash, lp, toHex, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { address } from './format/fields.js';
import { orderText, readOrderText } from './format/order.js';
import { encodePacket, NONCE_BYTES, packetHeaderBytes, wireHash } from './format/packet.js';
import { encodePriceAnswer, parsePriceAnswer, parseQuestion, type QuestionParts } from './format/price-question.js';
import { fresh, key32, type RandomBytes } from './given';
import { sealText, using } from './packet';

/** A question about rows, from checkQuestion. */
export interface PriceQuestion {
  dataset: string;
  edition: number;
  question: Question;
}

/** The same as it comes to the seller's program, which holds `question` to its own columns with checkQuestion. */
export type AskedPrice = Omit<PriceQuestion, 'question'> & { question: Record<string, unknown> };

/** What opens the answer (the buyer), and what seals it (the seller). */
export interface PriceKeys {
  kHire: Uint8Array;
  /** The one of the packet. */
  hash: string;
}

/** What a seller's program answers about the question itself, with the words for the buyer. That it is busy or still counting isn't sealed. */
export const PRICE_ANSWERS = Object.freeze({
  DATASET_EDITION_CHANGED: 'The seller sells another edition of this dataset now. Look at the dataset again and ask about that one; nothing was ordered.',
  DATASET_SALE_TOO_LARGE: 'One sale holds at most 20,000 rows and 100 MB, and this is more. Add a condition, set a lower limit, or buy the whole dataset if it has a price; nothing was ordered.',
  DATASET_SORT_TOO_LARGE: 'Sorting by this column takes too much memory on the seller\'s computer. Sort by another column, or narrow the question down; nothing was ordered.',
  DATASET_QUESTION_TOO_SLOW: 'This question takes the seller\'s computer too long. Ask something simpler, or buy the whole dataset if it has a price; nothing was ordered.',
  DATASET_NO_ROWS: 'No row of this dataset fits the question. Change it and ask again; nothing was ordered.',
  DATASET_QUESTION_INVALID: 'The seller\'s program can\'t answer this: the dataset isn\'t sold by the row, or the question names something that this edition doesn\'t have. Look at the dataset again; nothing was ordered.',
});
export type PriceAnswerCode = keyof typeof PRICE_ANSWERS;

/** How many rows fit, how long they are with their line breaks, and in which edition they were counted; or why there is no count. */
export type PriceAnswer = { rows: number; bytes: number; editionSha256: string } | { code: PriceAnswerCode };

const VERSION = 1;
const QUESTION = 'j41/v2/question';
const ANSWER = 'j41/v2/answer';
/** An order's content begins with the key of its commit. Nothing is signed here, so there is none. */
const NO_KEY = new Uint8Array(0);

const contextOf = (hireNonce: string, to: string, recipientKeyId: Uint8Array): WrapContext => ({ jobRef: hireNonce, senderIAddr: '-', recipientIAddr: to, recipientKeyId, purpose: 'hire-question' });
const questionKey = (kHire: Uint8Array, hireNonce: string): Uint8Array => hkdf32(QUESTION, kHire, lp(utf8(hireNonce)));

const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The field that isn't as it has to be, or null. Whether the question fits the dataset, only the seller's columns say. */
function wrongField({ dataset, edition, question }: Record<string, unknown>): string | null {
  if (typeof dataset !== 'string' || dataset === '') return 'dataset';
  if (!isWhole(edition, 1, Number.MAX_SAFE_INTEGER)) return 'edition';
  return isObject(question) && question.buy === 'rows' ? null : 'question';
}

function readAsked(text: string | null): AskedPrice {
  try {
    const { v, dataset, edition, question, ...more } = readOrderText('data', text as string);
    if (v === VERSION && Object.keys(more).length === 0 && !wrongField({ dataset, edition, question })) return { dataset, edition, question } as AskedPrice;
  } catch { /* not the one text of one object */ }
  throw new SealedHireError('HIRE_QUESTION_FORM');
}

/**
 * Seals a question for the seller. `intakeKey` comes from the seller's key binding, checked against the chain. Send `send` until there is an
 * answer, always the same one, and open that with `keep`.
 */
export async function sealPriceQuestion(p: PriceQuestion & { to: string; intakeKey: SealPublicKey; random?: RandomBytes }): Promise<{ send: QuestionParts; keep: PriceKeys }> {
  const { dataset, edition, question, intakeKey, random } = p;
  const to = address('To', p.to);
  const field = wrongField({ dataset, edition, question });
  if (field) throw new SealedHireError('HIRE_VALUE', field);
  let text: string;
  try {
    text = orderText('data', { dataset, edition, question, v: VERSION });
  } catch {
    throw new SealedHireError('HIRE_VALUE', 'question');
  }
  const kHire = fresh(random, 32);
  const hireNonce = toHex(fresh(random, 32));
  const nonce = fresh(random, NONCE_BYTES);
  if (!(intakeKey?.keyId instanceof Uint8Array)) throw new SealedHireError('HIRE_VALUE', 'intakeKey');
  const wrap = encodeWrap(await using(new SealedHireError('HIRE_VALUE', 'intakeKey'), wrapSecret(kHire, intakeKey, contextOf(hireNonce, to, intakeKey.keyId))));
  const header = { hireNonce, intakeKey: toHex(intakeKey.keyId) };
  const key = questionKey(kHire, hireNonce);
  const packet = encodePacket({ header, nonce, ct: sealText(key, nonce, NO_KEY, utf8(text), packetHeaderBytes(header)) });
  key.fill(0);
  return { send: { packet, wrap }, keep: { kHire, hash: wireHash(packet) } };
}

/**
 * Opens a question. `to` is this seller, and `intakeKeys` are all of its keys that are still kept. HIRE_QUESTION_NOT_OPENED: it is for another key,
 * so the buyer has to read the seller's key again. HIRE_QUESTION_FORM: it is no question. Answer with sealPriceAnswer(…, { kHire, hash }).
 */
export async function openPriceQuestion(parts: QuestionParts, to: string, intakeKeys: readonly SealKeyPair[]): Promise<PriceKeys & { asked: AskedPrice }> {
  const { packet, hash } = parseQuestion(parts);
  const mine = intakeKeys.find((k) => toHex(k.pub.keyId) === packet.header.intakeKey);
  if (!mine) throw new SealedHireError('HIRE_QUESTION_NOT_OPENED');
  let kHire: Uint8Array;
  try {
    kHire = await unwrapSecret(decodeWrap(parts.wrap), mine, contextOf(packet.header.hireNonce, to, mine.pub.keyId));
  } catch (e) {
    throw e instanceof SealError && e.code === 'SEAL_OPEN_FAILED' ? new SealedHireError('HIRE_QUESTION_NOT_OPENED') : e;
  }
  const key = questionKey(kHire, packet.header.hireNonce);
  let content: Uint8Array;
  try {
    content = unpad(aeadOpen(key, packet.nonce, packet.ct, packetHeaderBytes(packet.header)));
  } catch {
    throw new SealedHireError('HIRE_QUESTION_FORM');
  } finally {
    key.fill(0);
  }
  return { asked: readAsked(fromUtf8(content)), kHire, hash };
}

/** The key of the answer, and what is authenticated with it. */
function answerKey({ kHire, hash }: PriceKeys): { key: Uint8Array; about: Uint8Array } {
  if (!isHash(hash)) throw new SealedHireError('HIRE_VALUE', 'hash');
  return { key: hkdf32(ANSWER, key32('kHire', kHire), lp(utf8(hash))), about: lp(utf8(ANSWER), utf8(hash)) };
}

/** An answer in the right form, rebuilt; else null. */
function answerIn(value: unknown): PriceAnswer | null {
  if (!isObject(value)) return null;
  const { rows, bytes, editionSha256, code, ...more } = value;
  if (Object.keys(more).length > 0) return null;
  if (code !== undefined) return Object.keys(value).length === 1 && typeof code === 'string' && Object.hasOwn(PRICE_ANSWERS, code) ? { code: code as PriceAnswerCode } : null;
  return isWhole(rows, 1, MAX_SALE_ROWS) && isWhole(bytes, rows, MAX_SALE_BYTES) && isHash(editionSha256) ? { rows, bytes, editionSha256 } : null;
}

/** Seals the answer of the seller's program, the same length whatever it says. Each call takes a new random number, so the same question can be answered again. */
export function sealPriceAnswer(says: PriceAnswer, keys: PriceKeys, random?: RandomBytes): string {
  const answer = answerIn(says);
  if (!answer) throw new SealedHireError('HIRE_VALUE', 'answer');
  const { key, about } = answerKey(keys);
  const nonce = fresh(random, NONCE_BYTES);
  // The longest answer has less than 150 bytes, so all of them are filled up to the smallest size.
  const ct = sealText(key, nonce, NO_KEY, utf8(orderText('data', answer)), about);
  key.fill(0);
  return encodePriceAnswer({ nonce, ct });
}

/**
 * Opens the answer, and holds it against the question and the catalog's record of the edition that was asked about. A count that can't be right is
 * refused, as is a code that this program doesn't know. `keys` is `keep` of the question.
 */
export function openPriceAnswer(wire: string, keys: PriceKeys, { question, record }: { question: Question; record: Pick<CatalogDataset, 'rows' | 'bytes'> & { edition: { sha256: string } } }): PriceAnswer {
  const { nonce, ct } = parsePriceAnswer(wire);
  const { key, about } = answerKey(keys);
  let content: Uint8Array;
  try {
    content = unpad(aeadOpen(key, nonce, ct, about));
  } catch {
    throw new SealedHireError('HIRE_ANSWER_NOT_OPENED');
  } finally {
    key.fill(0);
  }
  let answer: PriceAnswer | null = null;
  try {
    answer = answerIn(readOrderText('data', fromUtf8(content) as string));
  } catch { /* not the one text of one object */ }
  if (!answer) throw new SealedHireError('HIRE_ANSWER_WRONG');
  if ('code' in answer) return answer;
  const limit = question.buy === 'rows' ? question.limit ?? MAX_SALE_ROWS : 0;
  const canBe = answer.rows <= Math.min(limit, record.rows) && answer.bytes <= record.bytes && answer.editionSha256 === record.edition.sha256;
  if (!canBe) throw new SealedHireError('HIRE_ANSWER_WRONG');
  return answer;
}
