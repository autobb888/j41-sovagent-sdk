/**
 * A sealed sale of data or a skill, at the program of its buyer: the text of the order, and what is looked at before anything is paid.
 *
 * Junction41 has the sealed parts before the buyer pays, and gives them out after it. It can't say whether they are what was ordered, because it reads
 * neither the order nor the list of the parts. So the buyer's program does: a program that doesn't have the keys of the hire must not pay a sealed sale.
 */
import type { CatalogDataset } from '../sovdata/catalog.js';
import { readManifest, type Manifest } from '../sovdata/manifest.js';
import { saleSize, sealedSaleTerms, type SealedSaleTerms } from '../sovdata/terms.js';
import { isHash, sha256, toHex } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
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
