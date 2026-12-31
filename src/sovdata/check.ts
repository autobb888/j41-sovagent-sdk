/**
 * Did the buyer get what they paid for? The buyer's program asks this of an opened delivery, and Junction41 asks the same
 * in a dispute.
 *
 *  - A whole purchase is right if it is the published edition, byte for byte. A package has to keep the rules for one too, and to
 *    hold the files of the list that the seller published: the buyer read that list, and not the package, before they paid.
 *  - Bought rows are right if there are as many as the terms say, if each fits the conditions, if they stand in the order
 *    that was asked for, and if the proof leads from them to the root that the seller published for everyone.
 *  - A line ends at \n and nowhere else, and the last line has its \n too.
 *
 * Not shown by any of this: that the data is true, or that nothing was left out. The order is checked between the rows
 * that came, so a better one that is missing isn't noticed. And if the edition has no root, nothing shows that a row is one
 * of the edition: the rows themselves, their numbers, and with them the order of equal rows, are only the seller's word.
 */
import { toHex } from './bytes.js';
import type { CatalogDataset } from './catalog.js';
import type { Hashes } from './hashes.js';
import { contentHash, type Manifest } from './manifest.js';
import { rootFromRows, rowLeaf } from './mmr.js';
import { compareRows, parseRow, rowTest, type NumberedRow } from './question.js';
import { decodeProof, type RowProof } from './row-proof.js';
import { saleTerms, sealedSaleTerms, type SaleTerms, type SealedSaleTerms } from './terms.js';
import { isHex, isObject, isSize } from './values.js';

export type ContentFailure =
  | 'CONTENT_SIZE'
  | 'CONTENT_HASH'
  | 'EDITION_HASH'
  | 'PACKAGE_BREAKS_RULES'
  | 'PACKAGE_DIFFERS'
  | 'ROW_UNREADABLE'
  | 'ROW_COUNT'
  | 'ROW_NOT_MATCHING'
  | 'ORDER'
  | 'ROW_PROOF'
  | 'PROOF_MISSING';

/** At most one entry for each code: the first that was found. A row is named by its place in the answer, from 1. */
export interface ContentCheck {
  ok: boolean;
  /** How many rows the content has. 0 for a file or a package, and if the content was refused before its lines were counted. */
  rows: number;
  failures: { code: ContentFailure; detail: string }[];
}

export interface Delivered {
  /** What the caller knows by itself: the terms from saleTerms or sealedSaleTerms, and the checked catalog's record of the edition in them. */
  terms: SaleTerms | SealedSaleTerms;
  record: Pick<CatalogDataset, 'datasetId' | 'kind' | 'fields' | 'rows' | 'edition' | 'format' | 'filesSha256'>;
  /** What the seller sent: the manifest from checkManifest, and the rest from openDelivery. */
  manifest: Manifest;
  content: Uint8Array;
  proof?: Uint8Array | null;
}

/** `packageFault` is the one of src/sovskills. Whoever checks a package has to bring it: without it there is no verdict on one. */
export interface ContentDeps {
  packageFault?(zip: Uint8Array, record: { format: string; filesSha256: string }, h: Pick<Hashes, 'sha256'>): { code: 'PACKAGE_BREAKS_RULES' | 'PACKAGE_DIFFERS'; detail: string } | null;
}

type Fail = (code: ContentFailure, detail: string) => void;

const LINE_BREAK = 10;

/**
 * Throws if the caller mixed something up. It is not for the seller to pay for that: a failure counts against them, and
 * in a dispute two of them pay the buyer back.
 */
function checkCaller({ terms, record }: Delivered, h: Hashes, { packageFault }: ContentDeps): void {
  if (!isObject(record) || !isObject(record.edition) || !Array.isArray(record.fields) || !['rows', 'file', 'package'].includes(record.kind)) {
    throw new TypeError('The record is not one of a checked catalog.');
  }
  const { rows, edition } = record;
  const checked = (terms?.v === 3 ? sealedSaleTerms : saleTerms)(terms, record, h);
  if (!checked.ok) throw new TypeError(`The terms do not fit the record: ${checked.message}`);
  if (edition.number !== terms.edition || edition.sha256 !== terms.editionSha256) throw new TypeError('The record is of another edition than the terms.');
  // A database gives large numbers as text, and null for a root that isn't there.
  if (!isSize(rows)) throw new TypeError('The record has no whole number of rows.');
  if (edition.rowsRoot != null && !isHex(edition.rowsRoot, 64)) throw new TypeError('The record has a root that is not 64 lower-case hex digits.');
  if (record.kind !== 'package') return;
  if (!isHex(record.filesSha256, 64) || typeof record.format !== 'string') throw new TypeError('The record of the package has no list of its files, or no format.');
  if (!packageFault) throw new TypeError("This program doesn't read packages.");
}

/** What the buyer calls it. */
const nounOf = ({ kind }: Delivered['record']): 'data' | 'skill' => (kind === 'package' ? 'skill' : 'data');

function hasRightSize({ content, manifest, record }: Delivered, fail: Fail): boolean {
  if (content instanceof Uint8Array && content.length === manifest?.bytes) return true;
  fail('CONTENT_SIZE', `The ${nounOf(record)} doesn't have the size that the seller signed for.`);
  return false;
}

/** What stands after the last line break is a line too. Counted byte by byte, because there may be 100 million lines. */
function countLines(content: Uint8Array): number {
  let breaks = 0;
  for (let i = 0; i < content.length; i++) if (content[i] === LINE_BREAK) breaks++;
  return content.length > 0 && content[content.length - 1] !== LINE_BREAK ? breaks + 1 : breaks;
}

/** The lines without their line breaks: windows on the content, not copies. */
function cutLines(content: Uint8Array): Uint8Array[] {
  const lines: Uint8Array[] = [];
  let at = 0;
  while (at < content.length) {
    const found = content.indexOf(LINE_BREAK, at);
    const end = found === -1 ? content.length : found;
    lines.push(content.subarray(at, end));
    at = end + 1;
  }
  return lines;
}

function checkWhole(d: Delivered, h: Hashes, { packageFault }: ContentDeps, fail: Fail): number {
  if (!hasRightSize(d, fail)) return 0;
  const hash = contentHash(d.content, null, h);
  const isNamed = hash === d.manifest.content;
  const isPublished = hash === d.terms.editionSha256;
  const what = nounOf(d.record);
  if (!isNamed) fail('CONTENT_HASH', `The seller signed for ${what === 'skill' ? 'another skill' : 'other data'} than this.`);
  if (!isPublished) fail('EDITION_HASH', `The ${what} isn't edition ${d.terms.edition} as the seller published it.`);
  if (!isNamed || !isPublished) return 0;
  if (d.record.kind === 'package') {
    const { format, filesSha256 } = d.record;
    const fault = packageFault!(d.content, { format: format!, filesSha256: filesSha256! }, h); // checkCaller has seen all three
    if (fault) fail(fault.code, fault.detail);
  }
  if (d.record.kind !== 'rows') return 0;
  // These are the published bytes, so a line nobody can read is no reason to refuse them. A wrong count is the catalog's fault.
  const rows = countLines(d.content);
  if (rows !== d.record.rows) fail('ROW_COUNT', `This edition has ${rows} rows, and the seller's catalog says ${d.record.rows}.`);
  return rows;
}

function readProof(bytes: Uint8Array): RowProof | null {
  try {
    return decodeProof(bytes);
  } catch {
    return null;
  }
}

/** What is wrong with the proof's counts and row numbers, or null. There are as many numbers as rows. */
function wrongNumbers({ rowsInEdition, indexes }: RowProof, { rows: editionRows, edition: { number, rowsRoot } }: Delivered['record']): string | null {
  // Refused, and not passed over: a caller who forgot the root would take these rows for proved.
  if (rowsRoot == null && rowsInEdition !== 0) return `The seller's proof doesn't belong to edition ${number}: nothing was published that it could be compared with.`;
  if (rowsRoot != null && rowsInEdition !== editionRows) return `The seller's proof is for an edition of ${rowsInEdition} rows, and edition ${number} has ${editionRows}.`;
  const seen = new Set<number>();
  for (const [k, index] of indexes.entries()) {
    if (index >= editionRows) return `Row ${k + 1} has a number in the seller's proof that edition ${number} doesn't have.`;
    if (seen.has(index)) return `Row ${k + 1} has the same number in the seller's proof as a row before it.`;
    seen.add(index);
  }
  return null;
}

/** Each row by itself, and against the one before it if there are row numbers. */
function checkEachRow(lines: Uint8Array[], indexes: number[] | null, { terms, record: { fields } }: Delivered, fail: Fail): void {
  const fits = rowTest(terms, fields);
  const compare = compareRows(terms, fields);
  const sortField = terms.buy === 'rows' ? terms.sort?.field : undefined;
  let before: (NumberedRow & { place: number }) | null = null;
  for (const [k, line] of lines.entries()) {
    const place = k + 1;
    const row = parseRow(line) as Record<string, unknown> | null;
    if (!row) {
      fail('ROW_UNREADABLE', `Row ${place} can't be read.`);
      continue;
    }
    if (!fits(row)) fail('ROW_NOT_MATCHING', `Row ${place} doesn't fit what was asked for.`);
    if (!indexes) continue;
    // Only the column that sorts, because a parsed row can take many times the memory of its line.
    const sortedBy = sortField === undefined ? {} : { [sortField]: row[sortField] };
    const here = { row: sortedBy, index: indexes[k], place };
    if (before && compare(before, here) > 0) fail('ORDER', `Row ${place} should come before row ${before.place} in the order that was asked for.`);
    before = here;
  }
}

/** Do these lines and the proof lead to the published root? A leaf is always made from the line itself. */
function leadsToRoot(lines: Uint8Array[], { indexes, salts, hashes }: RowProof, { rows, edition }: Delivered['record'], h: Hashes): boolean {
  const rising = indexes.map((_, k) => k).sort((a, b) => indexes[a] - indexes[b]);
  const leaves = rising.map((k) => rowLeaf(lines[k], salts[k], h));
  const root = rootFromRows(rows, rising.map((k) => indexes[k]), leaves, hashes, h);
  return root !== null && toHex(root) === edition.rowsRoot;
}

function checkRows(d: Delivered, wanted: number, h: Hashes, fail: Fail): number {
  if (!hasRightSize(d, fail)) return 0;
  if (d.proof == null) {
    fail('PROOF_MISSING', `The seller's proof is missing, so nothing shows that these rows were in edition ${d.terms.edition}.`);
    return 0;
  }
  // Before the fingerprint, because the salt of the fingerprint is in it.
  const proof = readProof(d.proof);
  if (!proof) {
    fail('ROW_PROOF', "The seller's proof can't be read.");
    return 0;
  }
  if (contentHash(d.content, proof.contentSalt, h) !== d.manifest.content) {
    fail('CONTENT_HASH', 'The seller signed for other data than this.');
    return 0;
  }
  const rows = countLines(d.content);
  if (rows !== wanted) {
    fail('ROW_COUNT', `The data has ${rows} rows, and ${wanted} were bought.`);
    return rows;
  }
  const proved = proof.indexes.length;
  const wrong = proved === rows ? wrongNumbers(proof, d.record) : null;
  if (proved !== rows) fail('ROW_COUNT', `The proof is for ${proved} rows, and ${wanted} were bought.`);
  if (wrong) fail('ROW_PROOF', wrong);
  const isNumbered = proved === rows && !wrong;

  const lines = cutLines(d.content);
  checkEachRow(lines, isNumbered ? proof.indexes : null, d, fail);
  if (d.content[d.content.length - 1] !== LINE_BREAK) fail('ROW_UNREADABLE', `Row ${rows} has no line break at its end.`);
  if (isNumbered && d.record.edition.rowsRoot != null && !leadsToRoot(lines, proof, d.record, h)) {
    fail('ROW_PROOF', `The seller's proof is wrong: it doesn't show that these rows were in edition ${d.terms.edition}.`);
  }
  return rows;
}

/**
 * The verdict on an opened delivery. Whatever the seller sent, this never throws, and no detail quotes it. The cheap
 * checks come first, and a content with the wrong size or fingerprint is never read.
 *
 * If terms and record aren't well formed or don't belong together, it throws a TypeError before it looks at anything of
 * the seller's. That is no verdict, and whoever calls this must not take it for a failure. The same goes for a package without
 * the SHA-256 of its list, and for a caller who brings nothing that reads packages.
 */
export function checkContent(d: Delivered, h: Hashes, deps: ContentDeps = {}): ContentCheck {
  checkCaller(d, h, deps);
  const failures: ContentCheck['failures'] = [];
  const fail: Fail = (code, detail) => {
    if (!failures.some((f) => f.code === code)) failures.push({ code, detail });
  };
  const rows = d.terms.buy === 'whole' ? checkWhole(d, h, deps, fail) : checkRows(d, d.terms.rows, h, fail);
  return { ok: failures.length === 0, rows, failures };
}
