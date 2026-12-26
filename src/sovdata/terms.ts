/**
 * The terms of a sale. The buyer signs their hash, the seller answers the question in them and seals to their address, and
 * Junction41 compares the rest with the catalog.
 *
 *   rows   {v:2, dataset, edition, editionSha256, buy:'rows', where, q?, sort?, limit?, rows, price, sale, sealTo}
 *   whole  {v:2, dataset, edition, editionSha256, buy:'whole', price, sale, sealTo}
 *
 * `saleTerms` says whether terms are well formed and the question fits the dataset's fields. Whether edition, price and
 * row count are the true ones is for whoever has the catalog and the rows.
 *
 * The same rules a second time, in Python: test/fixtures/dataset-terms-goldens.py.
 */
import { toHex } from './bytes.js';
import { canonicalJson } from './canonical.js';
import type { CatalogDataset } from './catalog.js';
import type { Hashes } from './hashes.js';
import { PRICE_FORM, isPrice, priceText, units } from './price.js';
import { MAX_SALE_ROWS, checkQuestion, type Question } from './question.js';
import { MAX_INTEGER, isCount, isHex, isObject, shownKey, visible } from './values.js';

export interface Sale {
  v: 2;
  dataset: string;
  edition: number;
  editionSha256: string;
  /** For one row, or for the whole. Decimal text, see price.ts. */
  price: string;
  /** The number Junction41 gave out for this buyer and this seller. Their key for this sale is made from it. */
  sale: number;
  /** The buyer's public address for this sale, as hex. The seller seals to it and to no other. */
  sealTo: string;
}

/** A question and what it costs. `rows` is how many rows answer the question. */
export type SaleTerms = Sale & (Extract<Question, { buy: 'whole' }> | (Extract<Question, { buy: 'rows' }> & { rows: number }));

export type SaleTermsResult = { ok: true; terms: SaleTerms; canonical: string; hash: string } | { ok: false; message: string };

/** What the terms are held against: a record of a checked catalog. */
export type SaleRecord = Pick<CatalogDataset, 'datasetId' | 'kind' | 'fields'>;

const MAX_TERMS_BYTES = 8192;
/** Good terms have at most about 300: 8 conditions of 32 values, and what is around them. */
const MAX_VALUES = 1000;
const TERMS_KEYS = ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'where', 'q', 'sort', 'limit', 'rows', 'price', 'sale', 'sealTo'];

/**
 * A copy that nobody else can change, so what is checked is what is signed. It runs no getter, and throws at the first
 * one, as at a hole, an object of another kind or one value too many. A proxy may throw by itself.
 */
function plainCopy(value: unknown, room = { left: MAX_VALUES }): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const member = (key: string): unknown => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !('value' in d)) throw new TypeError('not plain data');
    return plainCopy(d.value, room);
  };
  const take = (n: number): void => {
    if (!(n <= room.left)) throw new TypeError('too many values');
    room.left -= n;
  };
  if (Array.isArray(value)) {
    const length = Number(value.length);
    take(length);
    const list: unknown[] = [];
    for (let i = 0; i < length; i++) list.push(member(String(i)));
    return list;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && Object.getPrototypeOf(proto) !== null) throw new TypeError('not plain data');
  const keys = Object.keys(value);
  take(keys.length);
  // Without a prototype, __proto__ is a key like any other.
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of keys) copy[key] = member(key);
  return copy;
}

/** The terms rebuilt from their checked parts, or what is wrong with them. */
function check(t: unknown, record: SaleRecord): SaleTerms | string {
  if (!isObject(t)) return 'The terms must be an object.';
  for (const key of Object.keys(t)) if (!TERMS_KEYS.includes(key)) return `${shownKey(key)} is not a terms field.`;
  const { v, dataset, edition, editionSha256, buy, where, q, sort, limit, rows, price, sale, sealTo } = t;
  if (v !== 2) return 'v must be 2.';
  if (dataset === 'default') return 'The default dataset is not sold by these terms.';
  if (dataset !== record.datasetId) return 'dataset is not the dataset being hired.';
  if (!isCount(edition, MAX_INTEGER)) return `edition must be a whole number from 1 to ${MAX_INTEGER}.`;
  if (!isHex(editionSha256, 64)) return 'editionSha256 must be 64 lower-case hex digits.';
  if (buy === 'rows' && record.kind !== 'rows') return `A ${record.kind === 'package' ? 'skill' : 'file'} is only sold whole.`;
  const asked = checkQuestion({ buy, where, q, sort, limit }, record.fields);
  if (!asked.ok) return asked.message;
  if (!isPrice(price)) return `price must be ${PRICE_FORM}.`;
  if (!isCount(sale, MAX_INTEGER)) return `sale must be a whole number from 1 to ${MAX_INTEGER}.`;
  if (!isHex(sealTo, 86)) return 'sealTo must be 86 lower-case hex digits.';
  const { question } = asked;
  const head = { v, dataset: record.datasetId, edition, editionSha256 } as const;
  if (question.buy === 'whole') {
    return rows === undefined ? { ...head, ...question, price, sale, sealTo } : 'rows is not allowed when buying the whole dataset.';
  }
  if (!isCount(rows, MAX_SALE_ROWS)) return `rows must be a whole number from 1 to ${MAX_SALE_ROWS}.`;
  if (question.limit !== undefined && rows > question.limit) return 'rows must not be above limit.';
  return { ...head, ...question, rows, price, sale, sealTo };
}

/** Checks the terms a buyer sent, and returns them rebuilt, with the text and the hash that get signed. `input` may be anything. */
export function saleTerms(input: unknown, record: SaleRecord, h: Pick<Hashes, 'sha256'>): SaleTermsResult {
  let plain: unknown;
  try {
    plain = plainCopy(input);
  } catch {
    // Nothing is asked of what was thrown: it may be as hostile as the input.
    return { ok: false, message: `The terms must be plain data of at most ${MAX_VALUES} values.` };
  }
  const terms = check(plain, record);
  if (typeof terms === 'string') return { ok: false, message: terms };
  const canonical = canonicalJson(terms);
  const bytes = new TextEncoder().encode(canonical);
  if (bytes.length > MAX_TERMS_BYTES) return { ok: false, message: 'The terms are too long.' };
  return { ok: true, terms, canonical, hash: toHex(h.sha256(bytes)) };
}

/** What checked terms cost: rows x price, or the price of the whole. Exact. */
export function saleAmount(terms: SaleTerms): string {
  const price = units(terms.price);
  if (price === null) throw new TypeError('The terms hold no price.');
  return priceText(terms.buy === 'whole' ? price : price * BigInt(terms.rows));
}

/** A field's name: as it is if it is one plain word, and as JSON otherwise. */
function shownName(name: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(name) ? name : visible(JSON.stringify(name));
}

/**
 * The lines a buyer reads on the phone before signing. The price stands above everything that somebody wrote. Names and
 * some values are the seller's text: they stand in quotation marks, with no line break, no row of blanks that would push
 * their end to a line of its own, and no pile of marks that would reach into the line above. `kind`: the one of the catalog.
 */
export function saleLines(terms: SaleTerms, kind?: CatalogDataset['kind']): string[] {
  if (kind === 'package') return [`Skill: ${terms.dataset}`, `Edition: ${terms.edition}`, 'Buy: this edition', `Price: ${terms.price}`];
  const lines = [`Dataset: ${terms.dataset}`, `Edition: ${terms.edition}`];
  if (terms.buy === 'whole') return [...lines, 'Buy: the whole dataset', `Price: ${terms.price}`];
  lines.push(`Rows: ${terms.rows}`, `Price: ${terms.price} per row`);
  if (terms.q !== undefined) lines.push(`Question: ${visible(terms.q)}`);
  for (const { field, op, value } of terms.where) lines.push(`Where: ${shownName(field)} ${op} ${visible(JSON.stringify(value))}`);
  if (terms.sort) lines.push(`Sort: ${shownName(terms.sort.field)} ${terms.sort.dir}`);
  if (terms.limit !== undefined) lines.push(`Limit: ${terms.limit}`);
  return lines;
}
