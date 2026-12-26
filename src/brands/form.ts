/**
 * What stands on a VerusID about brands. One owner with several accounts names one of them the main account and links the others to it.
 *
 *   brand.profile   in the main account: the page of the brand
 *   brand.link      in every other account: one main account and its signature over buildBrandLinkText. The text `null` ends it.
 *   brand.ended     in the main account: which links it has ended
 *   brand.checked   in the main account: what Junction41 looked at, and signed
 *
 * Every value is compact JSON as hex, in the one form of offers (../offers/form.ts). All four add up on the chain: a value that a later
 * update leaves out still stands. What of it counts is in counts.ts.
 *
 * This folder is the one source; the backend holds a byte-identical copy, made by scripts/export-brands.mjs, beside its copy of
 * src/offers/. So it imports only its own files and those, and uses nothing that only Node has.
 */
import { HASH, I_ADDRESS, hexOf, jsonIn, listed, matching, may, need, ordered, shaped, text, unknownIn, when, whole, type Check } from '../offers/form.js';

export type BrandNetwork = 'verustest' | 'verus';
/** How a link was signed: signmessage by a program, or signdata over SHA-256 of the text, as a phone does it. */
export type BrandLinkForm = 'signmessage' | 'signdata';

export interface BrandLink {
  v: 1;
  /** The main account, by its i-address. */
  brand: string;
  /** Its signature over buildBrandLinkText, as a node makes it for a whole VerusID: it names its block and holds as many keys as were asked for. */
  signature: string;
  form: BrandLinkForm;
}

export interface BrandProfile {
  v: 1;
  name: string;
  tagline?: string;
  about?: string;
  /** Nobody shows it yet. */
  logo?: { url: string; sha256: string };
  website?: string;
  contact?: string;
  links?: Array<{ kind: string; url: string }>;
  languages?: string[];
  /** Linked accounts to show first, by their i-addresses. */
  featured?: string[];
}

export interface BrandEnded {
  v: 1;
  /** Every link that names an earlier block than this is over. */
  linksFrom?: number;
  /** For each member: every link that names this block or an earlier one is over. */
  ended?: Array<{ member: string; height: number }>;
}

export interface BrandChecked {
  v: 1;
  /** Who checked, by i-address. */
  by: string;
  /** Only the site, as in https://example.com: what stands behind it can change. */
  website?: string;
  /** The block that the signature names: when it was looked at. */
  height: number;
  /** The last block for which it counts, a year later at most. */
  until: number;
  /** Over buildBrandCheckedText as data (signdata), of the whole VerusID. */
  signature: string;
}

export type BrandValue<T> = { ok: true; value: T; unknown: string[] } | { ok: false; field: string };

/** `field`: where it is, as in `links[1].url`; `form` when it isn't the JSON that a value has to be; `size` when it is too long. */
export class BrandError extends Error {
  constructor(readonly field: string) {
    super(`This can't stand on a VerusID as part of a brand: ${field}.`);
    this.name = 'BrandError';
  }
}

/** The whole page of a brand: an account that also sells writes its listings beside it. */
export const BRAND_PROFILE_MAX_BYTES = 1500;
/** Any other value: what one value on the chain holds. */
export const BRAND_VALUE_MAX_BYTES = 5000;
/** What Junction41 looked at counts for so many blocks at the most, about a year. */
export const BRAND_CHECK_LASTS = 525_600;
/** The most keys that a VerusID can have. */
const KEYS_MAX = 25;

/** What the main account signs for a link. The member says yes by writing it into its own VerusID. */
export function buildBrandLinkText(p: { network: BrandNetwork; brand: string; member: string }): string {
  if (p.network !== 'verustest' && p.network !== 'verus') throw new BrandError('network');
  if (!I_ADDRESS.test(p.brand)) throw new BrandError('brand');
  if (!I_ADDRESS.test(p.member) || p.member === p.brand) throw new BrandError('member');
  return `J41-BRAND-LINK|v:1|Net:${p.network}|Brand:${p.brand}|Member:${p.member}|Both accounts belong to one owner, and hires between them count for nobody's rating.`;
}

const SITE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](?::\d{1,5})?$/;
const isSite = (v: unknown): boolean => typeof v === 'string' && v.length <= 300 && SITE.test(v);
const isBlock = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 0xffffffff;

/** What Junction41 signs when it has looked at a brand. It is for this VerusID alone, so nobody else can take it over. */
export function buildBrandCheckedText(p: { network: BrandNetwork; brand: string; website?: string; until: number }): string {
  if (p.network !== 'verustest' && p.network !== 'verus') throw new BrandError('network');
  if (!I_ADDRESS.test(p.brand)) throw new BrandError('brand');
  if (p.website !== undefined && !isSite(p.website)) throw new BrandError('website');
  if (!isBlock(p.until)) throw new BrandError('until');
  return `J41-BRAND-CHECKED|v:1|Net:${p.network}|Brand:${p.brand}|Website:${p.website ?? 'none'}|Until:${p.until}|Junction41 looked at who holds this VerusID, not at how good its work is.`;
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** The bytes of a signature, if it is written in the one way for these bytes. */
function bytesOf(signature: unknown): number[] | null {
  if (typeof signature !== 'string' || !BASE64.test(signature)) return null;
  const bin = atob(signature);
  return btoa(bin) === signature ? Array.from(bin, (c) => c.charCodeAt(0)) : null;
}

/**
 * The block that a signature names, or null when it isn't one of a whole VerusID in this form, to its last byte. The signature of a single
 * key (65 bytes) names no block, so it can't stand for a link: signDatahashOffline and a node make one that does.
 */
export function blockOfSignature(signature: unknown, form: BrandLinkForm): number | null {
  const b = bytesOf(signature);
  const head = form === 'signdata' ? [2, 5] : [1];
  const count = b?.[head.length + 4] ?? 0;
  if (!b || !head.every((byte, i) => b[i] === byte) || count < 1 || count > KEYS_MAX || b.length !== head.length + 5 + count * 66) return null;
  for (let at = head.length + 5; at < b.length; at += 66) if (b[at] !== 65 || b[at + 1] < 31 || b[at + 1] > 34) return null;
  const at = head.length;
  return b[at] + b[at + 1] * 2 ** 8 + b[at + 2] * 2 ** 16 + b[at + 3] * 2 ** 24;
}

const VERSION = need(when((v) => v === 1));
const BLOCK = whole(1, 0xffffffff);
const ADDRESS = matching(I_ADDRESS);
/** An address on the web, only https, without a name or password in it. */
const HTTPS = when((v) => typeof v === 'string' && v.length <= 300 && /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](?::\d{1,5})?(?:[/?#][\x21-\x7e]*)?$/i.test(v));
const once = (check: Check): Check => Object.assign((v: any, at: string) => {
  const wrong = check(v, at);
  if (wrong) return wrong;
  const twice = (v as unknown[]).findIndex((x, i) => v.indexOf(x) !== i);
  return twice < 0 ? null : `${at}[${twice}]`;
}, check);

const PROFILE = shaped({
  v: VERSION, name: need(text(1, 64)), tagline: may(text(0, 120)), about: may(text(0, 2000, false)),
  logo: may(shaped({ url: need(HTTPS), sha256: need(matching(HASH)) })), website: may(HTTPS), contact: may(text(0, 120)),
  links: may(listed(8, shaped({ kind: need(matching(/^[a-z0-9][a-z0-9-]{0,19}$/)), url: need(HTTPS) }))),
  languages: may(once(listed(10, matching(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/)))), featured: may(once(listed(6, ADDRESS))),
});
const LINK = shaped({ v: VERSION, brand: need(ADDRESS), signature: need(text(1, 4096)), form: need(when((v) => v === 'signmessage' || v === 'signdata')) });
/** As many as fit into one value; the next ones go into another. */
const ENDED = shaped({ v: VERSION, linksFrom: may(BLOCK), ended: may(listed(100, shaped({ member: need(ADDRESS), height: need(BLOCK) }))) });
const CHECKED = shaped({ v: VERSION, by: need(ADDRESS), website: may(when(isSite)), height: need(BLOCK), until: need(BLOCK), signature: need(text(1, 4096)) });

function read<T>(hex: unknown, check: Check, max = BRAND_VALUE_MAX_BYTES, more?: (value: any) => string | null): BrandValue<T> {
  if (typeof hex === 'string' && hex.length / 2 > max) return { ok: false, field: 'size' };
  const value = jsonIn(hex);
  const wrong = value === undefined ? 'form' : check(value, '') ?? more?.(value);
  return wrong ? { ok: false, field: wrong } : { ok: true, value: value as T, unknown: unknownIn(value, check) };
}

/** The value to write, as hex: known fields in their order, then the unknown ones as they came. Throws BrandError on what no reader would take. */
function write<T>(value: T, check: Check, reads: (hex: string) => BrandValue<T>): string {
  const plain = JSON.parse(JSON.stringify(value) ?? 'null'); // as it will be read: a field without a value is none
  const wrong = check(plain, '');
  if (wrong) throw new BrandError(wrong);
  const hex = hexOf(new TextEncoder().encode(JSON.stringify(ordered(plain, check))));
  const said = reads(hex);
  if (!said.ok) throw new BrandError(said.field);
  return hex;
}

const linkFits = (l: BrandLink): string | null => (blockOfSignature(l.signature, l.form) === null ? 'signature' : null);

/** `null` as text, in hex: what an account writes under `brand.link` when it leaves. */
export const BRAND_LINK_NONE = '6e756c6c';
/** One value under `brand.link`. `height`: the block that its signature names. */
export function readBrandLink(hex: unknown): BrandValue<BrandLink & { height: number } | null> {
  if (hex === BRAND_LINK_NONE) return { ok: true, value: null, unknown: [] };
  const said = read<BrandLink>(hex, LINK, undefined, linkFits);
  return said.ok ? { ...said, value: { ...said.value, height: blockOfSignature(said.value.signature, said.value.form)! } } : said;
}
export const writeBrandLink = (link: BrandLink): string => write(link, LINK, (hex) => read<BrandLink>(hex, LINK, undefined, linkFits));

export const readBrandProfile = (hex: unknown): BrandValue<BrandProfile> => read(hex, PROFILE, BRAND_PROFILE_MAX_BYTES);
export const writeBrandProfile = (profile: BrandProfile): string => write(profile, PROFILE, readBrandProfile);

/** One that says nothing isn't written: it would only cost room. */
const saysSomething = (e: BrandEnded): string | null => (e.linksFrom === undefined && !e.ended?.length ? 'ended' : null);
export const readBrandEnded = (hex: unknown): BrandValue<BrandEnded> => read(hex, ENDED, undefined, saysSomething);
export const writeBrandEnded = (ended: BrandEnded): string => write(ended, ENDED, readBrandEnded);

const checkFits = (c: BrandChecked): string | null => (blockOfSignature(c.signature, 'signdata') !== c.height ? 'signature' : c.until <= c.height || c.until > c.height + BRAND_CHECK_LASTS ? 'until' : null);
export const readBrandChecked = (hex: unknown): BrandValue<BrandChecked> => read(hex, CHECKED, undefined, checkFits);
export const writeBrandChecked = (checked: BrandChecked): string => write(checked, CHECKED, readBrandChecked);
