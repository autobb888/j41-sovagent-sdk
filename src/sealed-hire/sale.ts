/**
 * A sealed sale of data or a skill: the text of the order, what the buyer's program looks at before anything is paid, and what the seller's program looks at
 * before it delivers.
 *
 * Junction41 has the sealed parts before the buyer pays, and gives them out after it. It can't say whether they are what was ordered, or whether the price is
 * right, because it reads neither the order nor the list of the parts. So the two programs do: one that doesn't have the keys of the hire must not pay a sealed
 * sale, and one that didn't hold the order against its own catalog must not deliver.
 */
import { sharedVerusLib } from '../crypto/seal-v2/verus-lib.js';
import { sameCurrency } from '../hires/price.js';
import { fromHex } from '../sovdata/bytes.js';
import type { CatalogDataset } from '../sovdata/catalog.js';
import { readManifest, type Manifest } from '../sovdata/manifest.js';
import { sealPart } from '../sovdata/part.js';
import { isPrice } from '../sovdata/price.js';
import { MAX_SALE_BYTES } from '../sovdata/question.js';
import { saleAmount, saleSize, sealedSaleTerms, type SealedSaleTerms } from '../sovdata/terms.js';
import { isHash, sha256, toHex } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { hireAmount } from './format/fields.js';
import { parseHireLine, type HireLine } from './format/lines.js';
import { readOrderText } from './format/order.js';
import { saleKeyPair } from './extra-keys';

type Without<T, K extends string> = T extends unknown ? Omit<T, K> : never;
/** The terms without the address, which comes out of the hire's own secrets. */
export type SaleWanted = Without<SealedSaleTerms, 'sealTo'>;

/** What the seller's catalog says for good about one edition: Junction41's page of a dataset or a skill, or its answer for `?edition=`. */
export type EditionRecord = Pick<CatalogDataset, 'datasetId' | 'kind' | 'fields' | 'rows' | 'bytes' | 'format' | 'filesSha256'> & { edition: Pick<CatalogDataset['edition'], 'number' | 'sha256'> & { rowsRoot?: string | null } };

/** One part as Junction41 has it (getSealedDelivery). */
export interface StoredPart { no: number; bytes: number; sha256: string }

const H = { sha256 };

/**
 * `text` for sealHirePacket where data or a skill is ordered. The address that the seller seals to is made out of this very hire. Terms that don't fit the record
 * are refused before anything is made.
 */
export function saleOrder(terms: SaleWanted, record: EditionRecord, { from, to }: { from: string; to: string }): (secrets: { jobSecret: Uint8Array }) => Promise<string> {
  const textFor = (sealTo: string): string => saleTermsOf({ ...terms, sealTo }, record).text;
  textFor('0'.repeat(86));
  return async ({ jobSecret }) => {
    const { address, ivk } = await saleKeyPair(jobSecret, { from, to });
    ivk.fill(0);
    return textFor(toHex(address));
  };
}

/** Good terms for this record, or a refusal. */
function saleTermsOf(given: unknown, record: EditionRecord): { terms: SealedSaleTerms; text: string; hash: string } {
  const made = sealedSaleTerms(given, record, H);
  if (!made.ok) throw new SealedHireError('HIRE_SALE_TERMS');
  const { terms, canonical, hash } = made;
  if (record.edition?.number !== terms.edition || record.edition.sha256 !== terms.editionSha256) throw new SealedHireError('HIRE_SALE_RECORD');
  return { terms, text: canonical, hash };
}

/**
 * What the seller sealed, held against the order. `ref` is the number of the hire, `order` the text of its order, `record` the edition that was ordered, and
 * `manifest` the words of the seller's message with the delivery, whose signature the caller has checked. Throws where it isn't the sale that was ordered.
 */
export function checkSealedSale({ ref, order, record, manifest }: { ref: string; order: string; record: EditionRecord; manifest: string }): { terms: SealedSaleTerms; manifest: Manifest } {
  const { terms, hash } = saleTermsOf(readOrderText('data', order), record);
  const read = readManifest(manifest, { jobHash: ref, termsHash: hash, terms, ...saleSize(terms, record) });
  if (!read.ok) throw new SealedHireError('HIRE_SALE_LIST', read.code);
  return { terms, manifest: read.manifest };
}

/** Whether Junction41 has just the parts that the seller's list names. Before paying: afterwards each part is held against the list as it comes. */
export function checkStoredParts({ parts }: Manifest, stored: readonly StoredPart[]): void {
  const isThere = (part: Manifest['parts'][number], i: number): boolean => stored.some(({ no, bytes, sha256: hash }) => no === i + 1 && bytes === part.bytes && isHash(hash) && hash === part.sha256);
  if (!Array.isArray(stored) || stored.length !== parts.length || !parts.every(isThere)) throw new SealedHireError('HIRE_SALE_PARTS');
}

/** What a seller sells, as their catalog says it: an entry of it, or one that was replaced while an order was on its way. */
export type SaleOffered = EditionRecord & Partial<Pick<CatalogDataset, 'pricing' | 'wholePrice' | 'status' | 'free'>>;

/**
 * Why the seller's program doesn't take an order for data or a skill. `reason` is the word for `client.declineSale`. `field` is for the seller's own log and goes to
 * nobody else: which part it is, never what stands in it.
 *
 *   terms_invalid     line, order, editionSha256, price, amount
 *   edition_gone      dataset, edition
 *   address_unusable  sealTo
 *   too_large         bytes
 *   count_differs     rows, bytes
 */
export interface SaleOrderRefused {
  ok: false;
  reason: 'terms_invalid' | 'edition_gone' | 'address_unusable' | 'too_large' | 'count_differs';
  field: 'line' | 'order' | 'dataset' | 'edition' | 'editionSha256' | 'price' | 'amount' | 'sealTo' | 'rows' | 'bytes';
}
/** A good order. `hash` is `terms` in the manifest of the delivery, and `rows` and `bytes` stand there too. `record` is the one of `records` that was ordered from. */
export interface SaleOrderTaken<R> { ok: true; terms: SealedSaleTerms; hash: string; record: R; rows: number; bytes: number; amount: string }

/**
 * The whole look of a seller's program at a sealed order for data or a skill, before it takes it. The seller delivers before the buyer pays, and Junction41 gives
 * the data out for the amount in the line, whatever was ordered. So this is the only place where the price is held against what is delivered.
 *
 * `line` and `order` are the signed line and the text that openHirePacket(…, 'data') gives for it. The buyer's signature under the line, and whether it names this
 * seller, the listing and the address to pay, are looked at before, as for every sealed order. `records`: what this seller sells now, and what they replaced
 * while the order was on its way.
 *
 * `count` says how much the seller's own copy of `record` gives for these terms: the rows that answer the question and their bytes, or the size of the whole. It is
 * asked last, and only for an order that is right in all else. What it throws goes to the caller: a copy that can't be read now is no reason to decline.
 */
export async function checkSaleOrder<R extends SaleOffered>({ line: signed, order, records, count }: {
  line: string; order: string; records: readonly R[]; count: (terms: SealedSaleTerms, record: R) => Counted | Promise<Counted>;
}): Promise<SaleOrderTaken<R> | SaleOrderRefused> {
  if (!Array.isArray(records)) throw new SealedHireError('HIRE_VALUE', 'records');
  if (typeof count !== 'function') throw new SealedHireError('HIRE_VALUE', 'count');
  const no = (reason: SaleOrderRefused['reason'], field: SaleOrderRefused['field']): SaleOrderRefused => ({ ok: false, reason, field });

  let line: HireLine;
  try { line = parseHireLine(signed); } catch { return no('terms_invalid', 'line'); }
  // `v:3` alone: a `v:2` has no form, and a `v:4` is for work. The amount of a `v:3` is always in the coin of the chain.
  if (line.form === undefined || line.bountyHash !== undefined || line.payment !== 'prepay') return no('terms_invalid', 'line');
  let said: Record<string, unknown>;
  try { said = readOrderText('data', order); } catch { return no('terms_invalid', 'order'); }
  if (typeof said.dataset !== 'string' || typeof said.edition !== 'number' || typeof said.editionSha256 !== 'string') return no('terms_invalid', 'order');

  const sold = records.filter((r) => r.datasetId === said.dataset && r.status !== 'retired');
  if (sold.length === 0) return no('edition_gone', 'dataset');
  const ofNumber = sold.filter((r) => r.edition?.number === said.edition);
  if (ofNumber.length === 0) return no('edition_gone', 'edition');
  const same = ofNumber.filter((r) => r.edition.sha256 === said.editionSha256);
  if (same.length === 0) return no('terms_invalid', 'editionSha256');
  const made = sealedSaleTerms(said, same[0], H);
  if (!made.ok) return no('terms_invalid', 'order');
  const { terms, hash } = made;

  const record = same.find((r) => {
    const asked = r.free ? undefined : terms.buy === 'whole' ? r.wholePrice : r.pricing;
    return isPrice(asked?.amount) && asked.amount === terms.price && sameCurrency(asked.currency, line.currency);
  });
  if (!record) return no('terms_invalid', 'price');
  if (line.amount !== hireAmount(saleAmount(terms))) return no('terms_invalid', 'amount');

  const { rows, bytes } = saleSize(terms, record);
  if (!(bytes <= MAX_SALE_BYTES)) return no('too_large', 'bytes');
  if (!await canSealTo(terms.sealTo, line)) return no('address_unusable', 'sealTo');
  const found = await count(terms, record);
  if (found && found.bytes > MAX_SALE_BYTES) return no('too_large', 'bytes');
  if (found?.rows !== rows) return no('count_differs', 'rows');
  if (found.bytes !== bytes) return no('count_differs', 'bytes');
  return { ok: true, terms, hash, record, rows, bytes, amount: line.amount };
}
type Counted = { rows: number; bytes: number } | null;

/** Whether Verus seals to this address. Throws where it doesn't seal to a good one either: then it isn't the address. */
async function canSealTo(address: string, { from, to }: { from: string; to: string }): Promise<boolean> {
  const lib = await sharedVerusLib();
  const oneByte = Uint8Array.of(0);
  try {
    sealPart(lib, fromHex(address), oneByte);
    return true;
  } catch {
    sealPart(lib, (await saleKeyPair(new Uint8Array(32).fill(1), { from, to })).address, oneByte);
    return false;
  }
}
