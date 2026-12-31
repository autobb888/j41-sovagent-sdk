/**
 * What stands on an account, whether it sells or not, and where the program of a seller answers.
 *
 *   account.page        the page of the account, for people
 *   account.sovguard    one word: who checks what comes in when this account buys
 *   listing.endpoints   of a seller: the web address of their program, and of their catalog if that is somewhere else
 *   schema.rules        on the VerusIDs of Junction41: where the rules of a release are
 *
 * All but the word are compact JSON as hex, in the one form of offers (../offers/form.ts). Which of these keys an account has now, and
 * everything that a new seller writes, is in content.ts. All of it can be read by everybody for ever: a program says FOR_EVER before
 * somebody writes such a value for the first time.
 *
 * This folder is the one source; the backend holds a byte-identical copy, made by scripts/export-account.mjs, beside its copies of src/keys/
 * and src/offers/. So it imports only its own files and those, and uses nothing that only Node has.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { newestOf, type OfferValue } from '../offers/add-up.js';
import { HASH, HTTPS, I_ADDRESS, LANGUAGE, hexOf, listed, matching, may, need, once, readJson, shaped, text, when, writeJson, type Check, type JsonRead } from '../offers/form.js';
import { valueText, type SellerKind } from '../keys/index.js';

export type { JsonRead } from '../offers/form.js';

/** What a person reads before the first write of a page, a contact, the address of a program, the country of a computer, or the word about SovGuard. */
export const FOR_EVER = 'Everybody can read this, for ever, also after you have changed it.';

/**
 * `key`: the name of the key, as `account.page`. `field`: where in its value, as `links[1].url`; `form` or `word` when it is the value itself; `size` when it is too
 * long; `checksum` for a mistyped address.
 */
export class AccountError extends Error {
  readonly code = 'ACCOUNT_REFUSED';
  /** `why`: said where the place alone doesn't say it. */
  constructor(readonly key: string, readonly field: string, why = '') {
    super(`This can't stand under ${key} on a VerusID: ${field}.${why && ` ${why}`}`);
    this.name = 'AccountError';
  }
}

/** Nothing in it is needed. The page of a seller has no `name` and no `website`: those stand under `listing.*` (pageAsShown). */
export interface AccountPage {
  v: 1;
  name?: string;
  tagline?: string;
  /** May have line breaks. */
  about?: string;
  /** A program shows it only if the file has this SHA-256. */
  picture?: { url: string; sha256: string };
  website?: string;
  contact?: string;
  /** `kind`: one of PAGE_LINK_WORDS where one fits, else a word of one's own. Of two with one word the first counts, and nobody writes the second. */
  links?: Array<{ kind: string; url: string }>;
  languages?: string[];
  /** Linked accounts to show first, by their i-addresses. */
  featured?: string[];
}
export type AccountSovguard = 'none' | 'junction41';
/** What an account says of it now. Null: nothing. `unreadable`: something that no program can read. */
export type AccountSovguardNow = AccountSovguard | 'unreadable' | null;
export interface Endpoints {
  v: 1;
  /** Where the seller's program answers. */
  program?: string;
  /** Where the catalog of data or skills is, only if the program doesn't serve it. */
  catalog?: string;
}
export interface RulesPointer {
  v: 1;
  /** The VerusID that has the list of keys, by i-address. */
  keys: string;
  /** The folder with the files, so it ends with `/`. */
  url: string;
  /** SHA-256 over the fingerprints of RULES_FILES in it: `sha256sum defaults.json schema.json texts.json | sha256sum`. */
  sha256: string;
}

/** The whole page: a seller writes the listings beside it. */
export const ACCOUNT_PAGE_MAX_BYTES = 1500;
const VALUE_MAX_BYTES = 1000;
/** The words by which programs find a link. */
export const PAGE_LINK_WORDS = ['terms', 'privacy', 'imprint', 'docs', 'source', 'support', 'status'] as const;
/** What `schema.rules` speaks for, in this order. */
export const RULES_FILES = ['defaults.json', 'schema.json', 'texts.json'] as const;

const VERSION = need(when((v) => v === 1));
const PAGE = shaped({
  v: VERSION, name: may(text(1, 64)), tagline: may(text(0, 120)), about: may(text(0, 1500, false)),
  picture: may(shaped({ url: need(HTTPS), sha256: need(matching(HASH)) })), website: may(HTTPS), contact: may(text(0, 120)),
  links: may(listed(8, shaped({ kind: need(matching(/^[a-z0-9][a-z0-9-]{0,19}$/)), url: need(HTTPS) }))),
  languages: may(once(listed(10, LANGUAGE))), featured: may(once(listed(6, matching(I_ADDRESS)))),
});
/** Some addresses have the form, and every program throws at them: one with port 99999, for example. */
const canOpen = (address: string): boolean => { try { return Boolean(new URL(address)); } catch { return false; } };
const OPENED: Check = (v, at) => HTTPS(v, at) ?? (canOpen(v) ? null : at);
const ENDPOINTS = shaped({ v: VERSION, program: may(OPENED), catalog: may(OPENED) });
const POINTER = shaped({ v: VERSION, keys: need(matching(I_ADDRESS)), url: need((v, at) => HTTPS(v, at) ?? (v.endsWith('/') ? null : at)), sha256: need(matching(HASH)) });

const refuse = (key: string) => (field: string) => new AccountError(key, field);

/** One value under `account.page`. */
export const readAccountPage = (hex: unknown): JsonRead<AccountPage> => readJson(hex, PAGE, ACCOUNT_PAGE_MAX_BYTES);
const isEmpty = (v: unknown): boolean => v === '' || (Array.isArray(v) && v.length === 0);
/** The value to write. A field with nothing in it is left out. `{ v: 1 }` alone is the empty page, which takes the one before away. */
export const writeAccountPage = (page: AccountPage): string => {
  const hex = writeJson(Object.fromEntries(Object.entries(page).filter(([, v]) => !isEmpty(v))) as unknown as AccountPage, PAGE, readAccountPage, refuse('account.page'));
  const words = (page.links ?? []).map((link) => link.kind);
  const second = words.findIndex((word, i) => words.indexOf(word) !== i);
  if (second >= 0) throw new AccountError('account.page', `links[${second}].kind`);
  return hex;
};

/**
 * The page that an account has, out of every value that it ever wrote there: the newest counts, by its block. `wrong`: what is wrong with
 * that one. There is no page then, and the one before doesn't come back. Each value comes with its block, or this throws: the present state of a
 * VerusID has the page only until its next update, so it says nothing about it.
 */
export function accountPageNow(values: readonly OfferValue[]): { page: AccountPage | null; wrong: string | null } {
  const newest = newestOf(values, true);
  if (newest === undefined) return { page: null, wrong: null };
  const said = readAccountPage(newest);
  if (!said.ok) return { page: null, wrong: said.field };
  // What only a later version understands is nothing that a page could show.
  const saysSomething = Object.entries(said.value).some(([name, v]) => name !== 'v' && !said.unknown.includes(name) && !isEmpty(v));
  return { page: saysSomething ? said.value : null, wrong: null };
}

/** The value of a key that holds plain text. */
export const textValue = (said: string): string => hexOf(new TextEncoder().encode(said));

const LETTERS = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** What stands in front of the 20 bytes of an i-address, and of an R-address. */
const VERSIONS = [102, 60];
/** Whether the checksum in an i-address or an R-address fits the rest of it: a mistyped one has another. `said` has 34 letters of base58. */
export function isAddress(said: string): boolean {
  const hex = [...said].reduce((sum, letter) => sum * 58n + BigInt(LETTERS.indexOf(letter)), 0n).toString(16).padStart(50, '0');
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
  return bytes.length === 25 && VERSIONS.includes(bytes[0]) && hexOf(sha256(sha256(bytes.subarray(0, 21)))).slice(0, 8) === hex.slice(42);
}

/** The word under `account.sovguard`. A seller's SovGuard of their own is no word here: nobody else could act on it. */
export function readAccountSovguard(value: unknown): { ok: true; value: AccountSovguard } | { ok: false; field: 'word' } {
  const said = valueText(value);
  return said === 'none' || said === 'junction41' ? { ok: true, value: said } : { ok: false, field: 'word' };
}
export function writeAccountSovguard(word: AccountSovguard): string {
  const hex = textValue(word);
  if (!readAccountSovguard(hex).ok) throw new AccountError('account.sovguard', 'word');
  return hex;
}
/**
 * Whether an order keeps to the word of the account that buys: it can ask for more, never for less. `account`: what `readAccountContent` says of
 * `account.sovguard`. Null: nothing stands there, and then the order alone says it. `unreadable`: something does, and nobody knows what they meant,
 * so only an order with `junction41` keeps to it. Is this false, the order isn't made.
 */
export const keepsAccountSovguard = (account: AccountSovguardNow, order: AccountSovguard): boolean => order === 'junction41' || account === 'none' || account === null;

/** The value under `listing.endpoints`. One that names no address says nothing, so it is refused at `program`. */
export const readEndpoints = (hex: unknown): JsonRead<Endpoints> => readJson(hex, ENDPOINTS, VALUE_MAX_BYTES, (e: Endpoints) => (e.program === undefined && e.catalog === undefined ? 'program' : null));
export const writeEndpoints = (endpoints: Endpoints): string => writeJson(endpoints, ENDPOINTS, readEndpoints, (field) => {
  const said = (endpoints as unknown as Record<string, unknown>)[field];
  return new AccountError('listing.endpoints', field, HTTPS(said, field) === null && !canOpen(said as string) ? 'No program can open this address. Its port can be 65535 at most, for example.' : '');
});
/** Data, models and skills are handed over by the seller's program: without its address nobody can buy them. */
export const isProgramMissing = (kind: SellerKind, endpoints: Endpoints | null): boolean => (kind === 'data' || kind === 'model' || kind === 'skill') && !endpoints?.program;

/** One value under `schema.rules`. Each release writes one, and the newest counts. */
export const readRulesPointer = (hex: unknown): JsonRead<RulesPointer> => readJson(hex, POINTER, VALUE_MAX_BYTES);
export const writeRulesPointer = (pointer: RulesPointer): string => writeJson(pointer, POINTER, readRulesPointer, refuse('schema.rules'));
/** What `sha256` has to be for these files, byte for byte as they lie in the folder. Whoever fetched them compares it before believing them. */
export function rulesFingerprint(files: Readonly<Record<string, Uint8Array>>): string {
  const utf8 = new TextEncoder();
  const lines = RULES_FILES.map((name) => {
    if (!(files[name] instanceof Uint8Array)) throw new AccountError('schema.rules', name);
    return `${hexOf(sha256(files[name]))}  ${name}\n`;
  });
  return hexOf(sha256(utf8.encode(lines.join(''))));
}
