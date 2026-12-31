/**
 * A delivery: what the seller hands over for one sale, sealed in parts, and the manifest, the list of its contents. The
 * seller signs the manifest's hash. In a sealed hire the manifest is what the message with the delivery says (`manifestText`), and the
 * seller signs the hash of that message.
 *
 *   {v:1, job, terms, dataset, edition, editionSha256, buy, sealTo, rows, bytes, content, parts:[{kind, bytes, sha256}]}
 *
 *  - `job` is the job's hash and `terms` the hash of the terms that the buyer signed. The five after them repeat what the
 *    terms say.
 *  - The content is the bought rows, each with its \n, or everything that the edition holds. `rows` and `bytes` are its
 *    size, where a file has 0 rows, and `content` is its fingerprint (`contentHash`).
 *  - `parts` are the sealed parts in their order: the content, cut after every 16777216 bytes, and after it the proof of
 *    bought rows (row-proof.ts), which is always one part. `bytes` and `sha256` are over the part as it is stored, its
 *    header too, so whoever stores it can check it without a key.
 *
 * All of this can be checked before the buyer pays. Whether the content is what was bought shows only once the parts are
 * open: check.ts.
 */
import { compactSize, concat, toHex } from './bytes.js';
import { canonicalJson } from './canonical.js';
import { SealError } from './errors.js';
import type { Hashes } from './hashes.js';
import { DATA_DESCRIPTOR_KEY, MAX_PART_CONTENT, openPart, sealPart } from './part.js';
import { MAX_SALE_BYTES } from './question.js';
import { proofSize } from './row-proof.js';
import type { SaleTerms, SealedSaleTerms } from './terms.js';
import { isCount, isHex, isObject, isSize } from './values.js';
import type { VerusLib } from './verus-raw.js';

export interface DeliveryPart {
  kind: 'content' | 'proof';
  bytes: number;
  sha256: string;
}

export interface Manifest {
  v: 1;
  job: string;
  terms: string;
  dataset: string;
  edition: number;
  editionSha256: string;
  buy: 'rows' | 'whole';
  sealTo: string;
  rows: number;
  bytes: number;
  content: string;
  parts: DeliveryPart[];
}

/** What the caller knows about the sale by itself. */
export interface ExpectedDelivery {
  jobHash: string;
  termsHash: string;
  /** From saleTerms or sealedSaleTerms, like the hash. */
  terms: SaleTerms | SealedSaleTerms;
  /** As the seller counted them when the price was asked, or as the catalog has them for a whole purchase. For a sealed sale: saleSize. */
  rows: number;
  bytes: number;
}

export type ManifestRefusal =
  | 'MANIFEST_FORM'
  | 'MANIFEST_JOB'
  | 'MANIFEST_TERMS'
  | 'MANIFEST_ADDRESS'
  | 'MANIFEST_ROWS'
  | 'MANIFEST_BYTES'
  | 'MANIFEST_PARTS';

export type ManifestResult = { ok: true; manifest: Manifest } | { ok: false; code: ManifestRefusal; message: string };

const MANIFEST_KEYS = ['v', 'job', 'terms', 'dataset', 'edition', 'editionSha256', 'buy', 'sealTo', 'rows', 'bytes', 'content', 'parts'];
const PART_KEYS = ['kind', 'bytes', 'sha256'];

/**
 * The fingerprint of a content. Bought rows are hashed together with a random salt, which travels sealed in their proof:
 * Junction41 knows the question, and could try out guesses about a small answer on a plain hash. A whole purchase has no
 * salt (null), because its fingerprint is the one that the seller published.
 */
export function contentHash(content: Uint8Array, salt: Uint8Array | null, h: Pick<Hashes, 'sha256'>): string {
  return toHex(h.sha256(salt ? concat(content, salt) : content));
}

/** What the seller signs. Take the manifest from checkManifest. */
export function manifestHash(m: Manifest, h: Pick<Hashes, 'sha256'>): string {
  return toHex(h.sha256(new TextEncoder().encode(canonicalJson(m))));
}

/** How much of the content each part holds. No content at all is one empty part. */
function cuts(bytes: number): number[] {
  const sizes: number[] = [];
  let left = bytes;
  do {
    sizes.push(Math.min(left, MAX_PART_CONTENT));
    left -= MAX_PART_CONTENT;
  } while (left > 0);
  return sizes;
}

/** How long the part is that sealPart makes of so much content. Every field has its length in front, in 1 to 5 bytes. */
function sealedSize(content: number): number {
  const field = (n: number) => compactSize(n).length + n;
  const nodeForm = DATA_DESCRIPTOR_KEY.length + 1 + field(2 + field(content) + field(32));
  // Encrypting adds a tag of 16 bytes, and the part a header of 32.
  return 2 + field(nodeForm + 16) + field(32);
}

/** Exactly these keys, so that whoever signs or shows a manifest knows all that is in it. */
function hasKeys(x: unknown, keys: string[]): x is Record<string, unknown> {
  return isObject(x) && Object.keys(x).length === keys.length && keys.every((key) => Object.hasOwn(x, key));
}

function isText(x: unknown): x is string {
  return typeof x === 'string' && x !== '';
}

/**
 * The parts rebuilt, or null unless they are the ones that sealDelivery makes of so much content and, for bought rows, of
 * a proof that has room for the numbers of that many.
 */
function readParts(list: unknown[], bytes: number, boughtRows: number | null): DeliveryPart[] | null {
  const contents = cuts(bytes);
  const count = contents.length + (boughtRows === null ? 0 : 1);
  if (list.length !== count) return null;
  const parts: DeliveryPart[] = [];
  for (let i = 0; i < count; i++) {
    const item = list[i];
    if (!hasKeys(item, PART_KEYS)) return null;
    const { kind, bytes: size, sha256 } = item;
    const wanted = i === contents.length ? 'proof' : 'content';
    if (kind !== wanted || !isHex(sha256, 64) || !isCount(size, sealedSize(MAX_PART_CONTENT))) return null;
    if (wanted === 'content' ? size !== sealedSize(contents[i]) : size < sealedSize(proofSize(boughtRows!))) return null;
    parts.push({ kind: wanted, bytes: size, sha256 });
  }
  return parts;
}

// No message quotes the manifest: it is the seller's text.
function check(input: unknown, expect: ExpectedDelivery): ManifestResult {
  const refuse = (code: ManifestRefusal, message: string): ManifestResult => ({ ok: false, code, message });
  if (!hasKeys(input, MANIFEST_KEYS)) return refuse('MANIFEST_FORM', `A manifest has exactly the fields ${MANIFEST_KEYS.join(', ')}.`);
  const { v, job, terms: termsHash, dataset, edition, editionSha256, buy, sealTo, rows, bytes, content, parts: list } = input;
  if (v !== 1) return refuse('MANIFEST_FORM', 'v must be 1.');
  // What is compared with values from a database must be there, because null would equal null.
  if (!isText(job) || !isText(termsHash)) return refuse('MANIFEST_FORM', 'job and terms must be hashes.');
  if (!isSize(rows) || !isSize(bytes)) return refuse('MANIFEST_FORM', 'rows and bytes must be whole numbers of 0 or more.');
  if (!isHex(content, 64)) return refuse('MANIFEST_FORM', 'content must be 64 lower-case hex digits.');
  if (!Array.isArray(list)) return refuse('MANIFEST_FORM', 'parts must be a list.');

  const { terms } = expect;
  if (job !== expect.jobHash) return refuse('MANIFEST_JOB', 'The manifest is for another job.');
  if (termsHash !== expect.termsHash) return refuse('MANIFEST_TERMS', 'The manifest is for other terms.');
  if (dataset !== terms.dataset || edition !== terms.edition || editionSha256 !== terms.editionSha256 || buy !== terms.buy) {
    return refuse('MANIFEST_TERMS', 'dataset, edition, editionSha256 and buy must be those of the terms.');
  }
  // Caught here, and not after the buyer has paid.
  if (terms.buy === 'whole' && content !== terms.editionSha256) {
    return refuse('MANIFEST_TERMS', 'A whole purchase must have the fingerprint of the edition in the terms.');
  }
  if (sealTo !== terms.sealTo) return refuse('MANIFEST_ADDRESS', 'The manifest is for another address than the one in the terms.');
  if (rows !== expect.rows || (terms.buy === 'rows' && rows !== terms.rows)) {
    return refuse('MANIFEST_ROWS', 'The manifest has another number of rows than the sale.');
  }
  if (bytes !== expect.bytes || (terms.v === 3 && terms.buy === 'rows' && bytes !== terms.bytes)) return refuse('MANIFEST_BYTES', 'The manifest has another number of bytes than the sale.');
  if (bytes > MAX_SALE_BYTES) return refuse('MANIFEST_BYTES', `A delivery has at most ${MAX_SALE_BYTES} bytes.`);
  const parts = readParts(list, bytes, terms.buy === 'rows' ? rows : null);
  if (!parts) {
    return refuse('MANIFEST_PARTS', 'The parts must be the content, cut after every 16777216 bytes, and after it, if rows were bought, one proof that has room for them, each with its kind, size and sha256.');
  }
  return {
    ok: true,
    manifest: {
      v, job, terms: termsHash, dataset: terms.dataset, edition: terms.edition, editionSha256: terms.editionSha256, buy: terms.buy,
      sealTo: terms.sealTo, rows, bytes, content, parts,
    },
  };
}

/**
 * Is this the manifest of this sale? It comes back rebuilt from its checked parts, with the same hash. `input` may be
 * anything: this never throws. Whether the seller signed it is for the caller, with manifestHash.
 */
export function checkManifest(input: unknown, expect: ExpectedDelivery): ManifestResult {
  try {
    return check(input, expect);
  } catch {
    // Nothing is asked of what was thrown: it may be as hostile as the input.
    return { ok: false, code: 'MANIFEST_FORM', message: 'The manifest could not be read.' };
  }
}

/** The manifest as the words of a sealed delivery. Take it from checkManifest. */
export const manifestText = (m: Manifest): string => canonicalJson(m);

/** checkManifest for the words of a sealed delivery. Only the one text that manifestText makes of a manifest is one. */
export function readManifest(text: unknown, expect: ExpectedDelivery): ManifestResult {
  const no: ManifestResult = { ok: false, code: 'MANIFEST_FORM', message: 'The seller\'s message with the delivery is no manifest.' };
  let input: unknown;
  try {
    input = JSON.parse(text as string); // anything else than a text isn't the one that is compared below
  } catch {
    return no;
  }
  const read = checkManifest(input, expect);
  return read.ok && manifestText(read.manifest) !== text ? no : read;
}

function refused(what: string): SealError {
  return new SealError('SEAL_WIRE', `Delivery refused: ${what}.`);
}

/** The sealed parts, and the list of them for the manifest. Throws what sealPart throws, also for more than 100 MB. */
export function sealDelivery(
  lib: VerusLib,
  { address, content, proof }: { address: Uint8Array; content: Uint8Array; proof?: Uint8Array },
  h: Pick<Hashes, 'sha256'>,
): { parts: Uint8Array[]; list: DeliveryPart[] } {
  if (!(content instanceof Uint8Array)) throw refused('the content must be bytes');
  if (content.length > MAX_SALE_BYTES) throw new SealError('SEAL_TOO_LARGE', `A delivery has at most ${MAX_SALE_BYTES} bytes.`);
  const parts: Uint8Array[] = [];
  const list: DeliveryPart[] = [];
  const add = (kind: DeliveryPart['kind'], data: Uint8Array) => {
    const part = sealPart(lib, address, data);
    parts.push(part);
    list.push({ kind, bytes: part.length, sha256: toHex(h.sha256(part)) });
  };
  let at = 0;
  for (const size of cuts(content.length)) {
    add('content', content.subarray(at, at + size));
    at += size;
  }
  if (proof !== undefined) add('proof', proof);
  return { parts, list };
}

/**
 * What is in the parts. `manifest` is from checkManifest, and `parts` is whatever came. SEAL_WIRE: they aren't the
 * parts that the manifest names, in its order, and then none of them was opened. Otherwise it throws what openPart throws.
 */
export function openDelivery(
  lib: VerusLib,
  ivk: Uint8Array,
  manifest: Manifest,
  parts: Uint8Array[],
  h: Pick<Hashes, 'sha256'>,
): { content: Uint8Array; proof?: Uint8Array } {
  const list = manifest?.parts;
  if (!Array.isArray(list) || !Array.isArray(parts) || parts.length !== list.length) throw refused('not as many parts as the manifest names');
  for (let i = 0; i < list.length; i++) {
    const part = parts[i];
    if (!(part instanceof Uint8Array) || part.length !== list[i]?.bytes || toHex(h.sha256(part)) !== list[i].sha256) {
      throw refused(`part ${i + 1} is not the one that the manifest names`);
    }
  }
  const contents: Uint8Array[] = [];
  let proof: Uint8Array | undefined;
  for (let i = 0; i < list.length; i++) {
    const opened = openPart(lib, ivk, parts[i]);
    if (list[i].kind === 'proof') proof = opened;
    else contents.push(opened);
  }
  const content = concat(...contents);
  return proof ? { content, proof } : { content };
}
