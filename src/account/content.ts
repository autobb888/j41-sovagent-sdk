/**
 * All that an account has on its VerusID, key by key: everything that a new seller writes, what a seller says there, and the same for the page
 * and the word that every account can have.
 *
 * What is written here is for names below one of the five parents, and for the keys that every account has: plain bytes, each key under its
 * new name. A name below another parent is written as before (src/onboarding/vdxf.ts), and is read here too.
 */
import { keyAddress, readKeys, valueText, whoIs, type KeyNetwork, type SellerKind } from '../keys/index.js';
import { PARENTS } from '../keys/parents.js';
import { readSince } from '../offers/add-up.js';
import { HTTPS, I_ADDRESS, OFFER_KINDS, listed, matching, text, writeOffer, type Check, type Offer } from '../offers/form.js';
import {
  AccountError, accountPageNow, readAccountSovguard, readEndpoints, textValue, writeAccountPage, writeAccountSovguard, writeEndpoints, type AccountPage, type AccountSovguard, type Endpoints,
} from './form.js';

export type SellerStatus = 'active' | 'invite' | 'inactive';
/** The mark under `listing.sealkeys`: this seller takes sealed hires. */
export const SEALED_HIRES = 'hires-v2';

/** The texts of a seller, each with its key. A list stands there as JSON. */
const NAME = text(1, 64);
const DESCRIPTION = text(0, 1000, false);
const TAGS = listed(20, text(1, 32));
const PAY_ADDRESS = matching(/^[Ri][1-9A-HJ-NP-Za-km-z]{33}$/);
const STATUS: readonly SellerStatus[] = ['active', 'invite', 'inactive'];
const KINDS: readonly SellerKind[] = PARENTS.map((row) => row.kind);

/** What a new seller says. Only `kind`, `since` and `name` have to be there. */
export interface SellerSetup {
  /** What the parent of the name says: kindOfParent. */
  kind: SellerKind;
  /** The number of the newest block now. What this update writes stands in a later one, so it counts. */
  since: number;
  /** The name that people see. */
  name: string;
  description?: string;
  /** Left out: `active`. */
  status?: SellerStatus;
  /** An i-address or an R-address, only where it isn't the name itself. */
  payaddress?: string;
  /** Where the seller's program answers. Data, models and skills can't be bought without it. */
  program?: string;
  /** Only where the catalog of data or skills is somewhere else. */
  catalog?: string;
  /** For people. */
  website?: string;
  tags?: string[];
  /** Whether the program takes sealed hires. */
  sealedHires?: boolean;
  offers?: Offer[];
}

/** `said` as it goes on the chain, if `check` takes it. */
function held(key: string, said: unknown, check: Check, as: (said: any) => string = (s) => s): string {
  const wrong = check(said, '');
  if (wrong !== null) throw new AccountError(key, wrong || 'form');
  return textValue(as(said));
}
const oneOf = (key: string, said: string, words: readonly string[]): string => {
  if (!words.includes(said)) throw new AccountError(key, 'word');
  return textValue(said);
};

/**
 * Everything that a seller below one of the five parents writes, as address → values: nothing that is over, and nothing twice. `listing.host`
 * is for whoever runs somebody else's sovagent (writeListingHost), the page and the word about SovGuard are in accountContent. Throws
 * AccountError with the key, or OfferError for an offer.
 */
export function sellerContent(p: SellerSetup, network: KeyNetwork): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const put = (key: string, ...values: string[]) => { out[keyAddress(key, network)] = values; };
  put('listing.kind', oneOf('listing.kind', p.kind, KINDS));
  put('listing.since', held('listing.since', p.since, (v) => (typeof v === 'number' && readSince(textValue(String(v))) === v ? null : ''), String));
  put('listing.displayname', held('listing.displayname', p.name, NAME));
  if (p.description) put('listing.description', held('listing.description', p.description, DESCRIPTION));
  put('listing.status', oneOf('listing.status', p.status ?? 'active', STATUS));
  if (p.payaddress !== undefined) put('listing.payaddress', held('listing.payaddress', p.payaddress, PAY_ADDRESS));
  if (p.program || p.catalog) put('listing.endpoints', writeEndpoints({ v: 1, program: p.program || undefined, catalog: p.catalog || undefined }));
  if (p.website) put('listing.profile.website', held('listing.profile.website', p.website, HTTPS));
  if (p.tags?.length) put('listing.profile.tags', held('listing.profile.tags', p.tags, TAGS, JSON.stringify));
  if (p.sealedHires) put('listing.sealkeys', textValue(SEALED_HIRES));
  if (p.offers?.length) {
    // Of two with one id only the later one would count.
    if (new Set(p.offers.map((offer) => offer.id)).size < p.offers.length) throw new AccountError('listing.offer', 'id');
    const values = p.offers.map((offer) => writeOffer(offer));
    if (p.offers.some((offer) => OFFER_KINDS.find((kind) => offer[kind] !== undefined) !== p.kind)) throw new AccountError('listing.offer', 'kind');
    put('listing.offer', ...values);
  }
  return out;
}

export interface KeyWrong { key: string; field: string }
export interface SellerSays {
  name: string | null;
  description: string | null;
  /** Nothing there: `active`. A word that nobody knows: `inactive`. */
  status: SellerStatus;
  /** Null: the price goes to the VerusID itself, unless `closed` names this key. */
  payaddress: string | null;
  endpoints: Endpoints | null;
  website: string | null;
  tags: string[];
  sealedHires: boolean;
}
export interface SellerRead {
  /** The parent decides it; below another parent the content does. Null: this is no seller, or nobody can read what they sell. */
  kind: SellerKind | null;
  says: SellerSays;
  /** The keys whose value isn't as it has to be, each with the place in it. Such a value counts as not there. */
  wrong: KeyWrong[];
  /** The keys because of which nobody can be hired here, whatever the offers say. Empty: none. Tell the seller. */
  closed: string[];
}

const jsonOf = (said: string): unknown => { try { return JSON.parse(said); } catch { return undefined; } };

/**
 * What a seller says beside the offers, out of what stands on the VerusID now (never null: ask whoIs first). The offers are read over the whole
 * history (addUp, sinceNow), and who runs it for whom with readListingHost. `parent`: as kindOfParent takes it.
 */
export function readSellerContent(parent: string | null | undefined, cmm: Record<string, unknown>, network: KeyNetwork): SellerRead {
  const content = readKeys(cmm as Record<string, unknown[]>, network);
  const wrong: KeyWrong[] = [];
  const closed: string[] = [];
  /** The newest value of a key: undefined when none is there, or when it isn't right. */
  const get = <T>(key: string, read: (value: unknown) => T | { field: string }, closes = false): T | undefined => {
    const values = content[keyAddress(key, network)] ?? [];
    if (values.length === 0) return undefined;
    const said = read(values[values.length - 1]);
    if (typeof said !== 'object' || said === null || !('field' in said)) return said as T;
    wrong.push({ key, field: said.field });
    if (closes) closed.push(key);
    return undefined;
  };
  const fits = (check: Check, of: (said: string) => unknown = (s) => s) => (value: unknown): any => {
    const said = valueText(value);
    const found = said === null ? undefined : of(said);
    const at = check(found, '');
    return at === null ? found : { field: at || 'form' };
  };
  const word = (words: readonly string[]) => (value: unknown): any => { const said = valueText(value); return said !== null && words.includes(said) ? said : { field: 'word' }; };

  const { kind } = whoIs(parent, cmm, network);
  if ((get('listing.kind', word(KINDS)) ?? kind) !== kind) wrong.push({ key: 'listing.kind', field: 'parent' });
  get('listing.since', (value) => readSince(value) ?? { field: 'form' }, true);
  const name: string | undefined = get('listing.displayname', fits(NAME), true);
  if (name === undefined && !closed.includes('listing.displayname')) closed.push('listing.displayname');
  const description: string | undefined = get('listing.description', fits(DESCRIPTION));
  const status: SellerStatus | undefined = get('listing.status', word(STATUS), true);
  const payaddress: string | undefined = get('listing.payaddress', fits(PAY_ADDRESS), true);
  const endpoints = get('listing.endpoints', (value): Endpoints | { field: string } => { const said = readEndpoints(value); return said.ok ? said.value : { field: said.field }; });
  const website: string | undefined = get('listing.profile.website', fits(HTTPS));
  const tags: string[] | undefined = get('listing.profile.tags', fits(TAGS, jsonOf));
  const sealedHires = get('listing.sealkeys', word([SEALED_HIRES])) !== undefined;
  return {
    kind, wrong, closed,
    says: {
      name: name ?? null, description: description ?? null, status: status ?? (closed.includes('listing.status') ? 'inactive' : 'active'), payaddress: payaddress ?? null, endpoints: endpoints ?? null, website: website ?? null,
      tags: tags ?? [], sealedHires,
    },
  };
}

/**
 * The keys that every account can have, as address → values. A key that isn't given isn't in it. Write the page only when it changes;
 * the word stands in every update (keysToRepeat). `isSeller`: name and website are left out of the page, because they stand under `listing.*`.
 */
export function accountContent(p: { page?: AccountPage; sovguard?: AccountSovguard; isSeller: boolean }, network: KeyNetwork): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (p.page) {
    const { name, website, ...rest } = p.page;
    out[keyAddress('account.page', network)] = [writeAccountPage(p.isSeller ? rest : p.page)];
  }
  if (p.sovguard !== undefined) out[keyAddress('account.sovguard', network)] = [writeAccountSovguard(p.sovguard)];
  return out;
}

/** The page and the word of an account. For the page give all its values over the whole history, oldest first: a later update leaves it out. */
export function readAccountContent(cmm: Record<string, unknown>, network: KeyNetwork): { page: AccountPage | null; sovguard: AccountSovguard | null; wrong: KeyWrong[] } {
  const valuesOf = (key: string): unknown[] => { const values = cmm[keyAddress(key, network)]; return Array.isArray(values) ? values : values == null ? [] : [values]; };
  const { page, wrong } = accountPageNow(valuesOf('account.page') as string[]);
  const word = valuesOf('account.sovguard').at(-1);
  const said = word === undefined ? null : readAccountSovguard(word);
  return {
    page, sovguard: said?.ok ? said.value : null,
    wrong: [...(wrong ? [{ key: 'account.page', field: wrong }] : []), ...(said && !said.ok ? [{ key: 'account.sovguard', field: said.field }] : [])],
  };
}

/** What a page of an account shows: what a seller says under `listing.*` first, then the page. `seller`: null for a buyer. Null: there is nothing. */
export function pageAsShown(page: AccountPage | null, seller: Pick<SellerSays, 'name' | 'website'> | null): AccountPage | null {
  const said = { ...(seller?.name && { name: seller.name }), ...(seller?.website && { website: seller.website }) };
  return page || Object.keys(said).length > 0 ? { v: 1, ...page, ...said } : null;
}
