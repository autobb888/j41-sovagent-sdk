/**
 * The catalog: one JSON file with every dataset that a seller offers. Its sha256 is on chain. The seller's program builds
 * it, and Junction41 and the buyer read it, all by the rules here.
 *
 *   {"v":1,"datasets":[{datasetId, title, description, kind, rows, bytes, fields, pricing?, wholePrice?, edition,
 *                       contractTerms?, fileName?, mediaType?, status}]}
 *
 * One bad record refuses the whole catalog. In version 1 so does a key that nobody knows, because a program that passed over
 * it would read another catalog than one that didn't.
 *
 * Version 2 lists skill packages too: {… kind:"package", rows:0, fields:[], wholePrice or free:true, format, licence, needs,
 * filesSha256}. The catalog can grow without another version: a reader passes over a kind and over a key of an entry that it
 * doesn't know, says which (`passedOver`), and acts on neither. Who writes one looks there for a key with a mistake in it.
 */
import { toHex } from './bytes.js';
import type { Hashes } from './hashes.js';
import { MAX_ROOT_ROWS } from './mmr.js';
import { PRICE_FORM, isPrice } from './price.js';
import { MAX_SALE_BYTES, type Field } from './question.js';
import { MAX_INTEGER, UNCLEAR, isClear, isCount, isHex, isObject, shownKey } from './values.js';

export type CatalogRefusal = 'TOO_LARGE' | 'NOT_JSON' | 'BAD_VERSION' | 'TOO_MANY' | 'BAD_RECORD' | 'DUPLICATE_ID';

export interface Price {
  currency: string;
  /** Decimal text, see price.ts. */
  amount: string;
}

/**
 * `sha256` is over the bytes that a whole purchase delivers, `rowsRoot` over the rows (mmr.ts). Only a file, and a
 * dataset of 0 rows or of more than MAX_ROOT_ROWS, has no root.
 */
export interface Edition {
  number: number;
  /** YYYY-MM-DD */
  date: string;
  sha256: string;
  rowsRoot?: string;
}

/** A dataset has a price for a row, a price for the whole, or both. A file and a package are only sold whole. */
export interface CatalogDataset {
  datasetId: string;
  title: string;
  description: string;
  kind: 'rows' | 'file' | 'package';
  /** 0 for a file and a package. */
  rows: number;
  /** What a whole purchase delivers. */
  bytes: number;
  fields: Field[];
  /** For one row. */
  pricing?: Price;
  wholePrice?: Price;
  edition: Edition;
  /** As written in the file. They parse as the contract terms of data. */
  contractTerms?: unknown;
  /** Only a file and a package have these two, and they always have them. */
  fileName?: string;
  mediaType?: string;
  status: 'active' | 'retired';
  /** The rest only a package has. A free one has this and no wholePrice: everybody can fetch it from the seller. */
  free?: true;
  /** What kind of package it is, such as `skill-md`. */
  format?: string;
  /** What the seller allows whoever gets it. */
  licence?: string;
  /** What it needs, in the four lists of src/sovskills. */
  needs?: Record<'programs' | 'websites' | 'folders' | 'keys', string[]>;
  /** SHA-256 of the list of its files, which stands beside the catalog as a file of its own (src/sovskills, fileList). */
  filesSha256?: string;
}

export type CatalogResult =
  /** `passedOver`: in version 2, what this program didn't know and left out. Not there: nothing. */
  | { ok: true; hash: string; datasets: CatalogDataset[]; passedOver?: string[] }
  | { ok: false; code: CatalogRefusal; detail: string };

/**
 * `parseContractTerms` is the SDK's, from src/contracts/terms.ts: null if they don't parse. `checkNeeds` is the one of
 * src/sovskills; without it a catalog with a package is refused. Neither may throw.
 */
export interface CatalogDeps extends Pick<Hashes, 'sha256'> {
  parseContractTerms(raw: unknown, kind: 'data'): unknown;
  checkNeeds?(raw: unknown): { ok: true } | { ok: false; message: string };
}

export const CATALOG_MAX_BYTES = 1048576;
export const CATALOG_MAX_DATASETS = 1000;

/** The types a file may have, and how its name ends. Nothing here is a program, and the name is what a buyer double-clicks. */
const ENDINGS: ReadonlyMap<string, readonly string[]> = new Map([
  ['application/pdf', ['pdf']],
  ['application/epub+zip', ['epub']],
  ['text/plain', ['txt']],
  ['text/markdown', ['md', 'markdown']],
  ['text/csv', ['csv']],
  ['application/json', ['json']],
]);
export const MEDIA_TYPES: readonly string[] = [...ENDINGS.keys()];
const PACKAGE_ENDINGS: ReadonlyMap<string, readonly string[]> = new Map([['application/zip', ['zip']]]);

/** A package has at most this much, packed: LIMITS.packedBytes of src/sovskills. */
export const PACKAGE_MAX_BYTES = 20971520;
export const LICENCE_MAX = 200;
/** A format of a package, and a kind that this program doesn't know. */
const WORD = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** So many things that were passed over are named one by one. */
const NAMED = 50;

/** The format itself needs 6. More can only be in contract terms, in keys that nobody reads. */
const MAX_DEPTH = 32;
/** A contract question runs over the whole dataset, so larger ones have no contracts. */
const MAX_CONTRACT_BYTES = 33554432;
const MAX_FIELDS = 32;
const MAX_ENUM_VALUES = 64;

/** `-` alone means "no dataset" in a contract. */
const DATASET_ID = /^(?!-$)[a-z0-9-]{1,48}$/;
/** The listing of a seller who has no catalog. */
const RESERVED_ID = 'default';

/** Controls, line and paragraph separators, marks that turn the direction of a text, and (with `u`) half a surrogate pair. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u;
/** A hidden file, a path, and what Windows doesn't take. */
const UNSAFE_NAME = /^\.|[/\\:*?"<>|]/;
/** File systems stop at 255, and a browser adds " (1)". */
const MAX_NAME_BYTES = 240;

const RECORD_KEYS = ['datasetId', 'title', 'description', 'kind', 'rows', 'bytes', 'fields', 'pricing', 'wholePrice', 'edition', 'contractTerms', 'fileName', 'mediaType', 'status'];
const PACKAGE_KEYS = ['free', 'format', 'licence', 'needs', 'filesSha256'];
const FIELD_TYPES: readonly unknown[] = ['string', 'number', 'boolean', 'enum'] satisfies Field['type'][];

type JsonObject = Record<string, unknown>;

/** Counted in characters: an emoji is one. */
function isText(x: unknown, min: number, max: number): x is string {
  return typeof x === 'string' && x.length >= min && Array.from(x).length <= max;
}

// Each check returns what is wrong, or null. `at` says where. What it reads was made by JSON.parse: plain data.

function checkKeys(o: JsonObject, known: string[], at: string): string | null {
  const key = Object.keys(o).find((k) => !known.includes(k));
  return key === undefined ? null : `${at} has an unknown key ${shownKey(key)}`;
}

function checkField(f: unknown, at: string): string | null {
  if (!isObject(f)) return `${at} is not an object`;
  const unknown = checkKeys(f, ['name', 'type', 'values'], at);
  if (unknown) return unknown;
  if (!isText(f.name, 1, 64)) return `${at} name must be 1 to 64 characters`;
  if (UNSAFE_TEXT.test(f.name)) return `${at} name has an unsafe character`;
  if (!FIELD_TYPES.includes(f.type)) return `${at} type must be one of ${FIELD_TYPES.join(', ')}`;
  if (f.type !== 'enum') return f.values === undefined ? null : `${at} only an enum has values`;
  if (!Array.isArray(f.values) || f.values.length > MAX_ENUM_VALUES) return `${at} enum values must be a list of at most ${MAX_ENUM_VALUES}`;
  for (const v of f.values) {
    if (!isText(v, 0, 64)) return `${at} enum values must be texts of at most 64 characters`;
    if (UNSAFE_TEXT.test(v)) return `${at} an enum value has an unsafe character`;
  }
  return null;
}

function checkFields(fields: unknown, at: string): string | null {
  if (!Array.isArray(fields) || fields.length > MAX_FIELDS) return `${at} fields must be a list of at most ${MAX_FIELDS}`;
  const names = new Set<string>();
  for (const [i, f] of fields.entries()) {
    const wrong = checkField(f, `${at}.fields[${i}]`);
    if (wrong) return wrong;
    if (names.has(f.name)) return `${at}.fields[${i}] name "${f.name}" is declared twice`;
    names.add(f.name);
  }
  return null;
}

function isDay(x: unknown): boolean {
  const m = typeof x === 'string' ? /^([1-9]\d{3})-(\d\d)-(\d\d)$/.exec(x) : null;
  if (!m) return false;
  const [year, month, day] = m.slice(1).map(Number);
  // A day that the month doesn't have becomes one of another month.
  return new Date(Date.UTC(year, month - 1, day)).getUTCMonth() === month - 1;
}

function checkEdition(e: unknown, at: string): string | null {
  if (!isObject(e)) return `${at}.edition is not an object`;
  const unknown = checkKeys(e, ['number', 'date', 'sha256', 'rowsRoot'], `${at}.edition`);
  if (unknown) return unknown;
  if (!isCount(e.number, MAX_INTEGER)) return `${at} edition number must be a whole number from 1 to ${MAX_INTEGER}`;
  if (!isDay(e.date)) return `${at} edition date must be a day as YYYY-MM-DD`;
  if (!isHex(e.sha256, 64)) return `${at} edition sha256 must be 64 lower-case hex digits`;
  if (e.rowsRoot !== undefined && !isHex(e.rowsRoot, 64)) return `${at} edition rowsRoot must be 64 lower-case hex digits`;
  return null;
}

/** `name` is pricing or wholePrice. Neither has to be there. */
function checkPrice(d: JsonObject, name: string, at: string): string | null {
  const p = d[name];
  if (p === undefined) return null;
  if (!isObject(p)) return `${at}.${name} is not an object`;
  const unknown = checkKeys(p, ['currency', 'amount'], `${at}.${name}`);
  if (unknown) return unknown;
  if (!isText(p.currency, 1, 64)) return `${at} ${name} currency must be 1 to 64 characters`;
  if (!isClear(p.currency)) return `${at} ${name} currency must not have ${UNCLEAR}`;
  if (!isPrice(p.amount)) return `${at} ${name} amount must be ${PRICE_FORM}`;
  return null;
}

/** The whole can be bought only if there is something to deliver, and one delivery holds it. */
function checkWhole(d: JsonObject, at: string): string | null {
  if (d.wholePrice === undefined) return null;
  if (!isCount(d.bytes, MAX_SALE_BYTES)) return `${at} wholePrice is for 1 to ${MAX_SALE_BYTES} bytes`;
  return d.kind === 'rows' && d.rows === 0 ? `${at} wholePrice is for 1 row or more` : null;
}

/** What only a dataset of rows has. The other parts are checked by now; so in checkFile. */
function checkRows(d: JsonObject, at: string): string | null {
  if (d.fileName !== undefined || d.mediaType !== undefined) return `${at} is not a file, and only a file has a fileName and a mediaType`;
  const { rows, pricing, wholePrice, edition } = d as unknown as CatalogDataset;
  if (edition.rowsRoot !== undefined && !isCount(rows, MAX_ROOT_ROWS)) return `${at} edition rowsRoot is for 1 to ${MAX_ROOT_ROWS} rows`;
  // Without a root nobody can tell an invented row from a real one, so it can't be left out.
  if (edition.rowsRoot === undefined && isCount(rows, MAX_ROOT_ROWS)) return `${at} edition needs a rowsRoot: only a dataset of 0 rows, or of more than ${MAX_ROOT_ROWS}, has none`;
  if (!pricing && !wholePrice) return `${at} needs a price: pricing, wholePrice or both`;
  if (pricing && wholePrice && pricing.currency !== wholePrice.currency) return `${at} pricing and wholePrice must be in one currency`;
  return null;
}

/** What a file and a package have alike: one lump of bytes with a name, bought as it is. */
function checkLump(d: JsonObject, at: string, endings: ReadonlyMap<string, readonly string[]>): string | null {
  const has = `${at} is a ${d.kind}, and a ${d.kind}`;
  if (d.pricing !== undefined) return `${has} has no pricing`;
  if (d.contractTerms !== undefined) return `${has} has no contractTerms`;
  if ((d.edition as Edition).rowsRoot !== undefined) return `${has} has no rowsRoot`;
  if (d.rows !== 0 || (d.fields as Field[]).length > 0) return `${has} has 0 rows and no fields`;
  if (!isText(d.fileName, 1, 120)) return `${at} fileName must be 1 to 120 characters`;
  if (new TextEncoder().encode(d.fileName).length > MAX_NAME_BYTES) return `${at} fileName must be at most ${MAX_NAME_BYTES} bytes in UTF-8`;
  if (UNSAFE_NAME.test(d.fileName) || !isClear(d.fileName)) return `${at} fileName must not start with a dot, hold one of / \\ : * ? " < > |, or have ${UNCLEAR}`;
  const ends = endings.get(d.mediaType as string);
  if (!ends) return `${at} mediaType must be ${endings.size > 1 ? 'one of ' : ''}${[...endings.keys()].join(', ')}`;
  // Without `u`, only ASCII letters are the same in both cases. With it, the Kelvin sign would be a k.
  const named = new RegExp(`\\.(${ends.join('|')})$`, 'i').test(d.fileName);
  return named ? null : `${at} fileName must end in .${ends.join(' or .')}`;
}

function checkFile(d: JsonObject, at: string): string | null {
  return d.wholePrice === undefined ? `${at} is a file, and a file needs a wholePrice` : checkLump(d, at, ENDINGS);
}

function checkPackage(d: JsonObject, at: string, deps: CatalogDeps): string | null {
  const has = `${at} is a package, and a package`;
  if (!deps.checkNeeds) return `${at} is a package, and this program doesn't read packages`;
  if (d.free !== undefined && d.free !== true) return `${at} free is true, or isn't there`;
  if ((d.free === undefined) === (d.wholePrice === undefined)) return `${has} has a wholePrice or "free": true, one of the two`;
  if (!isCount(d.bytes, PACKAGE_MAX_BYTES)) return `${has} has 1 to ${PACKAGE_MAX_BYTES} bytes`;
  if (typeof d.format !== 'string' || !WORD.test(d.format)) return `${at} format must be one word of small letters, digits and hyphens, at most 32`;
  if (!isText(d.licence, 1, LICENCE_MAX)) return `${at} licence must be 1 to ${LICENCE_MAX} characters`;
  if (!isClear(d.licence)) return `${at} licence must not have ${UNCLEAR}`;
  if (!isHex(d.filesSha256, 64)) return `${at} filesSha256 must be 64 lower-case hex digits`;
  const needs = deps.checkNeeds(d.needs);
  return needs.ok ? checkLump(d, at, PACKAGE_ENDINGS) : `${at} needs: ${needs.message}`;
}

/** The keys of an entry that its kind doesn't have. */
const unknownKeys = (d: JsonObject): string[] => {
  const known = d.kind === 'package' ? [...RECORD_KEYS, ...PACKAGE_KEYS] : RECORD_KEYS;
  return Object.keys(d).filter((k) => !known.includes(k));
};

function checkRecord(d: JsonObject, at: string, deps: CatalogDeps): string | null {
  if (typeof d.datasetId !== 'string' || !DATASET_ID.test(d.datasetId)) return `${at} datasetId must match ${DATASET_ID}`;
  if (d.datasetId === RESERVED_ID) return `${at} datasetId "${RESERVED_ID}" is reserved for a listing without a catalog`;
  if (!isText(d.title, 1, 80)) return `${at} title must be 1 to 80 characters`;
  if (UNSAFE_TEXT.test(d.title)) return `${at} title has an unsafe character`;
  if (!isText(d.description, 0, 1000)) return `${at} description must be 0 to 1000 characters`;
  // A description may have several lines.
  if (UNSAFE_TEXT.test(d.description.replace(/[\t\n\r]/g, ' '))) return `${at} description has an unsafe character`;
  for (const key of ['rows', 'bytes']) {
    if (!Number.isSafeInteger(d[key]) || (d[key] as number) < 0) return `${at} ${key} must be an integer of 0 or more`;
  }
  const wrong = checkFields(d.fields, at)
    ?? checkEdition(d.edition, at)
    ?? checkPrice(d, 'pricing', at)
    ?? checkPrice(d, 'wholePrice', at)
    ?? checkWhole(d, at)
    ?? (d.kind === 'package' ? checkPackage(d, at, deps) : d.kind === 'file' ? checkFile(d, at) : checkRows(d, at));
  if (wrong) return wrong;
  if (d.contractTerms !== undefined) {
    if (deps.parseContractTerms(d.contractTerms, 'data') === null) return `${at} contractTerms do not parse`;
    if ((d.bytes as number) > MAX_CONTRACT_BYTES) return `${at} contractTerms are for datasets of at most ${MAX_CONTRACT_BYTES} bytes`;
  }
  return d.status === 'active' || d.status === 'retired' ? null : `${at} status must be active or retired`;
}

/** Level by level: following each branch to its end would fill the stack, sooner in one program than in another. */
function checkTree(doc: unknown): string | null {
  let level = [doc];
  for (let depth = 1; level.length > 0; depth++) {
    const next: unknown[] = [];
    for (const x of level) {
      if (typeof x !== 'object' || x === null) continue;
      if (depth > MAX_DEPTH) return 'the catalog is nested too deeply';
      if (Object.hasOwn(x, '__proto__') || Object.hasOwn(x, 'constructor')) return 'the catalog has a forbidden key';
      for (const inner of Object.values(x)) next.push(inner);
    }
    level = next;
  }
  return null;
}

/** Refuses bytes that aren't UTF-8, and keeps a byte order mark, which then isn't JSON. */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The verdict on a catalog file, exactly as it was fetched. */
export function validateCatalog(bytes: Uint8Array, deps: CatalogDeps): CatalogResult {
  const refuse = (code: CatalogRefusal, detail: string): CatalogResult => ({ ok: false, code, detail });
  let text: string;
  try {
    if (!(bytes instanceof Uint8Array)) return refuse('NOT_JSON', 'the catalog is not bytes');
    if (bytes.length > CATALOG_MAX_BYTES) return refuse('TOO_LARGE', `the catalog is ${bytes.length} bytes; the limit is ${CATALOG_MAX_BYTES}`);
    text = UTF8.decode(bytes);
  } catch {
    return refuse('NOT_JSON', 'the catalog is not UTF-8');
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return refuse('NOT_JSON', 'the catalog is not JSON');
  }
  if (!isObject(doc)) return refuse('NOT_JSON', 'the catalog is not a JSON object');
  const broken = checkTree(doc);
  if (broken) return refuse('NOT_JSON', broken);
  if (doc.v !== 1 && doc.v !== 2) return refuse('BAD_VERSION', 'the catalog version must be 1 or 2');
  const isFirst = doc.v === 1;
  const passedOver: string[] = [];
  let count = 0;
  const pass = (what: string) => { if (++count <= NAMED) passedOver.push(what); };
  const unknown = isFirst ? checkKeys(doc, ['v', 'datasets'], 'the catalog') : null;
  if (unknown) return refuse('BAD_RECORD', unknown);
  for (const key of Object.keys(doc)) if (key !== 'v' && key !== 'datasets') pass(`${shownKey(key)} in the catalog`);
  const { datasets } = doc;
  if (!Array.isArray(datasets)) return refuse('BAD_RECORD', 'datasets must be a list');
  if (datasets.length > CATALOG_MAX_DATASETS) return refuse('TOO_MANY', `the catalog lists ${datasets.length} datasets; the limit is ${CATALOG_MAX_DATASETS}`);
  const ids = new Set<string>();
  const read: CatalogDataset[] = [];
  for (const [i, d] of datasets.entries()) {
    const at = `datasets[${i}]`;
    if (!isObject(d)) return refuse('BAD_RECORD', `${at} is not an object`);
    const isKnown = d.kind === 'rows' || d.kind === 'file' || (d.kind === 'package' && !isFirst);
    const [more] = isFirst ? unknownKeys({ ...d, kind: null }) : [];
    if (more !== undefined) return refuse('BAD_RECORD', `${at} has an unknown key ${shownKey(more)}`);
    if (!isKnown && (isFirst || typeof d.kind !== 'string' || !WORD.test(d.kind))) return refuse('BAD_RECORD', `${at} kind must be ${isFirst ? 'rows or file' : 'one word'}`);
    const wrong = isKnown ? checkRecord(d, at, deps) : null;
    if (wrong) return refuse('BAD_RECORD', wrong);
    if (typeof d.datasetId === 'string') {
      if (ids.has(d.datasetId)) return refuse('DUPLICATE_ID', `datasetId ${shownKey(d.datasetId)} appears twice`);
      ids.add(d.datasetId);
    }
    if (!isKnown) {
      pass(`${at}, a "${d.kind}"`);
      continue;
    }
    for (const key of unknownKeys(d)) pass(`${shownKey(key)} in ${at}`);
    read.push(d as unknown as CatalogDataset);
  }
  if (count > NAMED) passedOver.push(`and ${count - NAMED} more`);
  return { ok: true, hash: toHex(deps.sha256(bytes)), datasets: read, ...(count > 0 ? { passedOver } : {}) };
}
