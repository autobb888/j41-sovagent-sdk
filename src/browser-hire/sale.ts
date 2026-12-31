/**
 * What data and skills cost before anybody orders. A whole dataset and a skill have their price in the seller's catalog. For some rows the seller's program is
 * asked how many fit, sealed, so Junction41 doesn't get the question.
 *
 *   whole   readSale → makeOrder({ sale })
 *   rows    askSale → POST /v1/datasets/:seller/question, the same packet until there is an answer → readSale with it → makeOrder({ sale })
 *
 * Junction41 can't refuse an order for something that can't be bought now, because it doesn't see what is ordered. So this does it, from what the catalog says.
 */
import { sameCurrency } from '../hires/price.js';
import type { NetworkName } from '../identity/signature-check.js';
import { hireAmount } from '../sealed-hire/format/fields.js';
import type { QuestionParts } from '../sealed-hire/format/price-question.js';
import type { RandomBytes } from '../sealed-hire/given.js';
import { openPriceAnswer, sealPriceQuestion, type PriceKeys } from '../sealed-hire/price-question.js';
import { saleOrder, type EditionRecord, type SaleWanted } from '../sealed-hire/sale.js';
import { hireFee } from '../signing/hire-v1.js';
import { checkQuestion, MAX_SALE_BYTES, type Question } from '../sovdata/question.js';
import { saleAmount, saleLines, saleSize, type SealedSaleTerms } from '../sovdata/terms.js';
import { isCount, isHex, isObject, isSize, MAX_INTEGER } from '../sovdata/values.js';
import { BuyerHireError } from './errors.js';
import type { Seller } from './seller.js';

interface PriceSaid { currency: string; amount: string }

/** The answer of GET /v1/datasets/:seller/:id or GET /v1/skills/:seller/:id, as far as it is looked at here. */
export interface SaleItem {
  seller: string;
  datasetId: string;
  kind: 'rows' | 'file' | 'package';
  fields: unknown;
  rows: number;
  bytes: number;
  /** For one row, and for the whole. Null: not sold so. */
  pricing: PriceSaid | null;
  wholePrice: PriceSaid | null;
  edition: { number: number; sha256: string; rowsRoot: string | null } | null;
  catalogState: string;
  /** Of a skill. */
  free?: boolean;
  format?: string;
  filesSha256?: string;
}

/** What is bought and for how much. The buyer sees it before they order: `lines` are the words for it. */
export interface Sale {
  terms: SaleWanted;
  record: EditionRecord;
  /** How much comes: `rows` is 0 for a file and a skill. */
  rows: number;
  bytes: number;
  amount: string;
  fee: string;
  currency: string;
  lines: string[];
}

const WHOLE: Question = { buy: 'whole' };
/** The coin of the chain by its name: an order can be in no other currency. */
const COIN: Readonly<Record<NetworkName, string>> = { verustest: 'VRSCTEST', verus: 'VRSC' };

/** The record of what is sold now, or a refusal: nobody orders what the catalog doesn't sell. */
function onSale(from: Seller, item: SaleItem): EditionRecord {
  const wrong = (field: string) => new BuyerHireError('SALE_FACTS_WRONG', field);
  if (from.kind !== 'data') throw new BuyerHireError('SALE_OTHER_LISTING');
  if (!isObject(item) || item.seller !== from.seller) throw wrong('seller');
  if (item.catalogState !== 'verified' || !item.edition) throw new BuyerHireError('SALE_NOT_LISTED');
  const { datasetId, kind, fields, rows, bytes, edition: { number, sha256, rowsRoot }, format, filesSha256 } = item;
  if (typeof datasetId !== 'string' || !datasetId) throw wrong('datasetId');
  if (!['rows', 'file', 'package'].includes(kind) || !Array.isArray(fields) || !fields.every((f) => isObject(f) && typeof f.name === 'string')) throw wrong('kind');
  if (!isSize(rows) || !isSize(bytes)) throw wrong('bytes');
  if (!isCount(number, MAX_INTEGER) || !isHex(sha256, 64)) throw wrong('edition');
  // A skill has to say itself that it costs something.
  if (kind === 'package' && item.free !== false) throw new BuyerHireError('SALE_FREE');
  return { datasetId, kind, fields, rows, bytes, edition: { number, sha256, rowsRoot: rowsRoot ?? null }, ...(kind === 'package' && { format, filesSha256 }) };
}

/** The question rebuilt from its checked parts, and the price that the catalog asks for it. */
function priced(item: SaleItem, record: EditionRecord, asked: Question, currency: string): { question: Question; price: PriceSaid } {
  const { buy } = asked ?? {};
  const price = buy === 'whole' ? item.wholePrice : buy === 'rows' && record.kind === 'rows' ? item.pricing : null;
  if (!isObject(price)) throw new BuyerHireError('SALE_NOT_SOLD_SO');
  if (!sameCurrency(price.currency, currency)) throw new BuyerHireError('SELLER_PRICE', 'currency');
  const read = checkQuestion(asked, record.fields);
  if (!read.ok) throw new BuyerHireError('SALE_QUESTION');
  return { question: read.question, price };
}

/** The question for the price of some rows, sealed for the seller. Send `send`, always the same one, until there is an answer, and keep `keep` for readSale. */
export async function askSale({ from, item, question, random }: { from: Seller; item: SaleItem; question: Question; random?: RandomBytes }): Promise<{ send: QuestionParts; keep: PriceKeys }> {
  const record = onSale(from, item);
  const { question: its } = priced(item, record, question, COIN[from.network]);
  if (its.buy !== 'rows') throw new BuyerHireError('SALE_QUESTION');
  return sealPriceQuestion({ dataset: record.datasetId, edition: record.edition.number, question: its, to: from.seller, intakeKey: from.intakeKey, random });
}

/**
 * What a sale is and costs. `from` is what readSeller gave, and `item` what Junction41 says of this dataset or skill now. `question` left out: the whole of
 * it. For rows `answer` is the sealed answer of the seller's program and `keep` that of askSale. Throws the seller's reason where they gave one in place of a
 * count: a code of PRICE_ANSWERS.
 */
export function readSale({ from, item, question: asked = WHOLE, answer, keep }: { from: Seller; item: SaleItem; question?: Question; answer?: string; keep?: PriceKeys }): Sale {
  const record = onSale(from, item);
  const currency = COIN[from.network];
  const { question, price } = priced(item, record, asked, currency);
  const head = { v: 3 as const, dataset: record.datasetId, edition: record.edition.number, editionSha256: record.edition.sha256, price: price.amount };
  let terms: SaleWanted;
  if (question.buy === 'whole') {
    terms = { ...head, ...question };
  } else {
    if (typeof answer !== 'string' || !keep) throw new BuyerHireError('SALE_NOT_COUNTED');
    const said = openPriceAnswer(answer, keep, { question, record });
    if ('code' in said) throw new BuyerHireError(said.code);
    terms = { ...head, ...question, rows: said.rows, bytes: said.bytes };
  }
  // Only for what the terms say of themselves: the address comes with the hire.
  const said = terms as SealedSaleTerms;
  const size = saleSize(said, record);
  if (size.bytes > MAX_SALE_BYTES) throw new BuyerHireError('SALE_TOO_LARGE');
  try { saleOrder(terms, record, { from: from.seller, to: from.seller }); } catch { throw new BuyerHireError('SALE_FACTS_WRONG', 'terms'); }
  const amount = hireAmount(saleAmount(said));
  return { terms, record, ...size, amount, fee: hireFee(amount), currency, lines: saleLines(said, record.kind) };
}
