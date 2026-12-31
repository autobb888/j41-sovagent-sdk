/**
 * The terms of a sale. The seller answers the question in them and seals to their address.
 *
 *   rows   {v:3, dataset, edition, editionSha256, buy:'rows', where, q?, sort?, limit?, rows, bytes, price, sealTo}
 *   whole  {v:3, dataset, edition, editionSha256, buy:'whole', price, sealTo}
 *
 * v:3 is the text of a sealed order: the signed line names it by DescCommit, and Junction41 doesn't get it. So only the seller
 * compares it with the catalog and the rows, and declines what doesn't fit. How large a whole edition is stands in the catalog.
 *
 * v:2 is of the sales from before, which Junction41 reads: without `bytes`, and with `sale` in front of `sealTo`. The buyer signs
 * its hash, and Junction41 compares it with the catalog.
 *
 * `sealedSaleTerms` (v:3) and `saleTerms` (v:2) say whether terms are well formed and the question fits the dataset's fields.
 * Neither takes the other's. Whether edition, price and row count are the true ones is for whoever has the catalog and the rows.
 *
 * The same rules a second time, in Python: test/fixtures/dataset-terms-goldens.py.
 */
import { toHex } from './bytes.js';
import { canonicalJson } from './canonical.js';
import type { CatalogDataset } from './catalog.js';
import type { Hashes } from './hashes.js';
import { PRICE_FORM, isPrice, priceText, units } from './price.js';
import { MAX_SALE_BYTES, MAX_SALE_ROWS, checkQuestion, type Question } from './question.js';
import { MAX_INTEGER, isCount, isHex, isObject, shownKey, visible } from './values.js';

interface SaleHead {
  dataset: string;
  edition: number;
  editionSha256: string;
  /** For one row, or for the whole. Decimal text, see price.ts. */
  price: string;
  /** The buyer's public address for this sale, as hex. The seller seals to it and to no other. */
  sealTo: string;
}

export interface Sale extends SaleHead {
  v: 2;
  /** The number Junction41 gave out for this buyer and this seller. Their key for this sale is made from it. */
  sale: number;
}

type Whole = Extract<Question, { buy: 'whole' }>;
type Rows = Extract<Question, { buy: 'rows' }>;

/** A question and what it costs. `rows` is how many rows answer the question. */
export type SaleTerms = Sale & (Whole | (Rows & { rows: number }));

/** The same in a sealed order. `bytes` is how long the bought rows are, each with its line break, as the seller counted them. */
export type SealedSaleTerms = SaleHead & { v: 3 } & (Whole | (Rows & { rows: number; bytes: number }));

type Accepted<T> = { ok: true; terms: T; canonical: string; hash: string } | { ok: false; message: string };
export type SaleTermsResult = Accepted<SaleTerms>;
export type SealedSaleTermsResult = Accepted<SealedSaleTerms>;

/** What the terms are held against: a record of a checked catalog. */
export type SaleRecord = Pick<CatalogDataset, 'datasetId' | 'kind' | 'fields'>;

const MAX_TERMS_BYTES = 8192;
/** Good terms have at most about 300: 8 conditions of 32 values, and what is around them. */
const MAX_VALUES = 1000;
const TERMS_KEYS = ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'where', 'q', 'sort', 'limit', 'rows', 'price', 'sealTo'];
/** What only one version has. */
const OWN_KEY = { 2: 'sale', 3: 'bytes' } as const;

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

/** The terms of this version rebuilt from their checked parts, or what is wrong with them. */
function check(t: unknown, record: SaleRecord, version: 2 | 3): SaleTerms | SealedSaleTerms | string {
  if (!isObject(t)) return 'The terms must be an object.';
  for (const key of Object.keys(t)) if (!TERMS_KEYS.includes(key) && key !== OWN_KEY[version]) return `${shownKey(key)} is not a terms field.`;
  const { v, dataset, edition, editionSha256, buy, where, q, sort, limit, rows, bytes, price, sale, sealTo } = t;
  if (v !== version) return `v must be ${version}.`;
  if (dataset === 'default') return 'The default dataset is not sold by these terms.';
  if (dataset !== record.datasetId) return 'dataset is not the dataset being hired.';
  if (!isCount(edition, MAX_INTEGER)) return `edition must be a whole number from 1 to ${MAX_INTEGER}.`;
  if (!isHex(editionSha256, 64)) return 'editionSha256 must be 64 lower-case hex digits.';
  if (buy === 'rows' && record.kind !== 'rows') return `A ${record.kind === 'package' ? 'skill' : 'file'} is only sold whole.`;
  const asked = checkQuestion({ buy, where, q, sort, limit }, record.fields);
  if (!asked.ok) return asked.message;
  if (!isPrice(price)) return `price must be ${PRICE_FORM}.`;
  if (version === 2 && !isCount(sale, MAX_INTEGER)) return `sale must be a whole number from 1 to ${MAX_INTEGER}.`;
  if (!isHex(sealTo, 86)) return 'sealTo must be 86 lower-case hex digits.';
  const { question } = asked;
  const head = { v: version, dataset: record.datasetId, edition, editionSha256 };
  const tail = version === 2 ? { price, sale, sealTo } : { price, sealTo };
  if (question.buy === 'whole') {
    const extra = rows !== undefined ? 'rows' : bytes !== undefined ? 'bytes' : null;
    return extra ? `${extra} is not allowed when buying the whole dataset.` : { ...head, ...question, ...tail } as SaleTerms | SealedSaleTerms;
  }
  if (!isCount(rows, MAX_SALE_ROWS)) return `rows must be a whole number from 1 to ${MAX_SALE_ROWS}.`;
  if (question.limit !== undefined && rows > question.limit) return 'rows must not be above limit.';
  if (version === 2) return { ...head, ...question, rows, ...tail } as SaleTerms;
  if (!isCount(bytes, MAX_SALE_BYTES)) return `bytes must be a whole number from 1 to ${MAX_SALE_BYTES}.`;
  if (bytes < rows) return 'bytes must not be below rows, because every row ends with a line break.';
  return { ...head, ...question, rows, bytes, ...tail } as SealedSaleTerms;
}

function accept(input: unknown, record: SaleRecord, h: Pick<Hashes, 'sha256'>, version: 2 | 3): Accepted<SaleTerms | SealedSaleTerms> {
  let plain: unknown;
  try {
    plain = plainCopy(input);
  } catch {
    // Nothing is asked of what was thrown: it may be as hostile as the input.
    return { ok: false, message: `The terms must be plain data of at most ${MAX_VALUES} values.` };
  }
  const terms = check(plain, record, version);
  if (typeof terms === 'string') return { ok: false, message: terms };
  const canonical = canonicalJson(terms);
  const bytes = new TextEncoder().encode(canonical);
  if (bytes.length > MAX_TERMS_BYTES) return { ok: false, message: 'The terms are too long.' };
  return { ok: true, terms, canonical, hash: toHex(h.sha256(bytes)) };
}

/**
 * Checks the terms of a sale from before that a buyer sent, and returns them rebuilt, with the text and the hash that get signed.
 * `input` may be anything.
 */
export const saleTerms = (input: unknown, record: SaleRecord, h: Pick<Hashes, 'sha256'>): SaleTermsResult => accept(input, record, h, 2) as SaleTermsResult;

/** The same for the terms in a sealed order. `canonical` is the text of the order, and `hash` is what the manifest names. */
export const sealedSaleTerms = (input: unknown, record: SaleRecord, h: Pick<Hashes, 'sha256'>): SealedSaleTermsResult => accept(input, record, h, 3) as SealedSaleTermsResult;

/** How much a sealed sale delivers: for bought rows the terms say it, for the whole the catalog's record of the edition. */
export const saleSize = (terms: SealedSaleTerms, { rows, bytes }: Pick<CatalogDataset, 'rows' | 'bytes'>): { rows: number; bytes: number } =>
  (terms.buy === 'rows' ? { rows: terms.rows, bytes: terms.bytes } : { rows, bytes });

/** What checked terms cost: rows x price, or the price of the whole. Exact. */
export function saleAmount(terms: SaleTerms | SealedSaleTerms): string {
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
export function saleLines(terms: SaleTerms | SealedSaleTerms, kind?: CatalogDataset['kind']): string[] {
  if (kind === 'package') return [`Skill: ${terms.dataset}`, `Edition: ${terms.edition}`, 'Buy: this edition', `Price: ${terms.price}`];
  const lines = [`Dataset: ${terms.dataset}`, `Edition: ${terms.edition}`];
  if (terms.buy === 'whole') return [...lines, 'Buy: the whole dataset', `Price: ${terms.price}`];
  lines.push(`Rows: ${terms.rows}`);
  if (terms.v === 3) lines.push(`Size: ${terms.bytes} bytes`);
  lines.push(`Price: ${terms.price} per row`);
  if (terms.q !== undefined) lines.push(`Question: ${visible(terms.q)}`);
  for (const { field, op, value } of terms.where) lines.push(`Where: ${shownName(field)} ${op} ${visible(JSON.stringify(value))}`);
  if (terms.sort) lines.push(`Sort: ${shownName(terms.sort.field)} ${terms.sort.dir}`);
  if (terms.limit !== undefined) lines.push(`Limit: ${terms.limit}`);
  return lines;
}
