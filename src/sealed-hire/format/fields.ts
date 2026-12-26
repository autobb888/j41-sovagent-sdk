/**
 * The fields of the signed lines of a hire, sealed (lines.ts) or not (signing/hire-v1.ts): how each value is written, and how a line is
 * taken apart and held against itself.
 *
 * A line has only printable ASCII, and `|` stands only between two fields. Reading builds the line again and compares: there is one way
 * to write each one.
 */
import { SealedHireError } from './errors.js';
import { concat, fromUtf8, isHash, utf8 } from './bytes.js';

/**
 * Whether a server of Junction41 reads what is sent to that side: 'j41', or null for none (`-` in the line). Whether they
 * have no SovGuard or one of their own isn't said to the other side.
 */
export type HireSovguard = 'j41' | null;

/**
 * What the hash in `Terms:` is made of: an entry of `agent.services` (listingTermsHash), an offer (offerHash), or nothing, because the listing
 * is on no chain. The same three words as TERMS_FORMS of src/offers.
 */
export type HireForm = 'entry' | 'offer' | 'none';
export const HIRE_FORMS: readonly HireForm[] = Object.freeze(['entry', 'offer', 'none'] as const);

/** No line is longer: a name of 100 characters takes up to 1,200, everything else together less than 1,100. */
export const HIRE_LINE_MAX = 2300;

/** What stands at the end of an order that is paid before the work begins. */
export const PAY_FIRST = 'I request this job and agree to pay upfront before work begins.';
export const SENTENCE = 'sentence on paying';

const NAME_MAX = 100;
const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
const PAY_ADDRESS = /^[A-Za-z0-9]{25,100}$/;
const CURRENCY = /^[\x21-\x7b\x7d\x7e]{1,20}$/;
const OWN_COIN = /^(?:VRSCTEST|VRSC)$/;
const OFFER_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const TIME = /^(?:0|[1-9]\d{0,14})$/;
const LONE_SURROGATE = /[\ud800-\udfff]/u;

export function bad(field: string): never {
  throw new SealedHireError('HIRE_VALUE', field);
}

function matching(field: string, v: unknown, form: RegExp): string {
  return typeof v === 'string' && form.test(v) ? v : bad(field);
}

export const address = (field: string, v: unknown): string => matching(field, v, I_ADDRESS);
export const payAddress = (field: string, v: unknown): string => matching(field, v, PAY_ADDRESS);
/** Can this be the `id` of an offer? */
export const isOfferId = (v: unknown): v is string => typeof v === 'string' && OFFER_ID.test(v);

export function hash(field: string, v: unknown): string {
  return isHash(v) ? v : bad(field);
}

/** A hash, or `-` for nothing. Nothing is null: what isn't given at all is refused. */
export const hashOrNothing = (field: string, v: unknown): string => (v === null ? '-' : hash(field, v));
export const readNothing = (s: string): string | null => (s === '-' ? null : s);

export function time(field: string, v: unknown): string {
  return typeof v === 'number' && TIME.test(String(v)) ? String(v) : bad(field);
}

export function oneOf(field: string, v: unknown, allowed: readonly string[]): string {
  return typeof v === 'string' && allowed.includes(v) ? v : bad(field);
}

/** The shortest text for exactly this number. None if it takes more than 8 decimals: nobody signs an amount that was rounded. */
function exact(n: number): string | undefined {
  for (let d = 0; d <= 8 && n >= 0 && n < 1e10; d++) if (Number(n.toFixed(d)) === n) return n.toFixed(d);
  return undefined;
}

/** Up to 8 decimals and no zeros at the end, as in the texts of contracts. */
function decimal(field: string, v: unknown): string {
  const s = typeof v === 'number' ? exact(v) : v;
  const m = typeof s === 'string' ? /^(\d{1,10})(?:\.(\d{1,8}))?$/.exec(s) : null;
  if (!m) return bad(field);
  const whole = m[1].replace(/^0+(?=\d)/, '');
  const rest = (m[2] ?? '').replace(/0+$/, '');
  return rest ? `${whole}.${rest}` : whole;
}

/** An amount as it stands in a line and in the reason of a request: `12.50` and 12.5 are both `12.5`. For comparing two. */
export const hireAmount = (v: number | string, field = 'amount'): string => decimal(field, v);
/** The currency, if it can stand in a line. */
export const hireCurrency = (v: unknown, field = 'currency'): string => matching(field, v, CURRENCY);
export const money = (field: string, amount: unknown, currency: unknown): string => `${decimal(field, amount)} ${hireCurrency(currency, field)}`;
/** The same in the texts from `J41-HIRE|v:1` on: only the coin of the chain, by its name. */
export const ownMoney = (field: string, amount: unknown, currency: unknown): string => `${decimal(field, amount)} ${matching(field, currency, OWN_COIN)}`;

/** `1.5 VRSC` in its two halves. Anything else, and a fee in another currency, is found when the line is built again. */
export function halves(s: string): [amount: string, currency: string] {
  const at = s.indexOf(' ');
  return at < 0 ? [s, ''] : [s.slice(0, at), s.slice(at + 1)];
}

/** Junction41's part of this price: 5 %, counted in satoshis, and a half satoshi is rounded up. */
export function hireFee(amount: number | string): string {
  const [whole, rest = ''] = decimal('Amt', amount).split('.');
  const fee = (BigInt(whole + rest.padEnd(8, '0')) * 5n + 50n) / 100n;
  const digits = fee.toString().padStart(9, '0');
  return decimal('Fee', `${digits.slice(0, -8)}.${digits.slice(-8)}`);
}

export function encodedName(v: unknown): string {
  if (typeof v !== 'string' || v === '' || LONE_SURROGATE.test(v) || [...v].length > NAME_MAX) return bad('Svc');
  let out = '';
  for (const b of utf8(v)) {
    out += b >= 0x20 && b <= 0x7e && b !== 0x25 && b !== 0x7c ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

export function decodedName(s: string): string {
  const bytes: Uint8Array[] = [];
  for (const m of s.matchAll(/%([0-9A-F]{2})|([^])/g)) bytes.push(m[1] ? Uint8Array.of(parseInt(m[1], 16)) : utf8(m[2]));
  return fromUtf8(concat(...bytes)) ?? '';
}

export const sovguard = (field: string, v: unknown): string => (v === null ? '-' : oneOf(field, v, ['j41']));
export const readSovguard = (s: string): HireSovguard => (s === '-' ? null : (s as HireSovguard));

/** Which listing is hired, and on which terms. `service` is the listing's name, exactly as on the chain, or the `id` of an offer. */
export interface HiredListing {
  service: string;
  form: HireForm;
  /** Null for `none`, and only there. */
  termsHash: string | null;
}

export function listingFields(p: HiredListing): Array<[name: string, value: string]> {
  const form = oneOf('Form', p.form, HIRE_FORMS);
  const isNamed = form !== 'offer' || isOfferId(p.service);
  return [
    ['Svc', isNamed ? encodedName(p.service) : bad('Svc')],
    ['Form', form],
    ['Terms', form === 'none' ? (p.termsHash === null ? '-' : bad('Terms')) : hash('Terms', p.termsHash)],
  ];
}

export const readListing = (svc: string, form: string, terms: string): HiredListing => ({ service: decodedName(svc), form: form as HireForm, termsHash: readNothing(terms) });

export const joined = (kind: string, version: string, fields: ReadonlyArray<[name: string, value: string]>, end?: string): string =>
  [kind, version, ...fields.map(([name, value]) => (name ? `${name}:${value}` : value)), ...(end === undefined ? [] : [end])].join('|');

/** The version of a line of this kind, as `v:1`. */
export function versionOf(text: unknown, kind: string): string {
  if (typeof text !== 'string' || text.length > HIRE_LINE_MAX || !text.startsWith(`${kind}|`)) throw new SealedHireError('HIRE_LINE', 'kind of text');
  return text.split('|', 2)[1];
}

/** The values between the bars. `names` says how each one starts; an empty name is a value without one. */
export function values(text: unknown, kind: string, version: string, names: readonly string[]): string[] {
  const its = versionOf(text, kind);
  if (its !== version) throw /^v:\d+$/.test(its) ? new SealedHireError('HIRE_LINE_VERSION') : new SealedHireError('HIRE_LINE', 'v');
  const parts = (text as string).split('|').slice(2);
  names.forEach((name, i) => {
    if (parts[i] === undefined || (name && !parts[i].startsWith(`${name}:`))) throw new SealedHireError('HIRE_LINE', name || 'fields');
  });
  if (parts.length !== names.length) throw new SealedHireError('HIRE_LINE', 'fields');
  return parts.map((part, i) => (names[i] ? part.slice(names[i].length + 1) : part));
}

/** The names of the fields that differ between two texts of the same number of fields. */
function differing(a: string, b: string, names: readonly string[]): string {
  const [x, y] = [a.split('|').slice(2), b.split('|').slice(2)];
  return names[x.findIndex((part, i) => part !== y[i])] || 'fields';
}

/** What was read of a text, as long as `build` gives the same text for it again. `names`: what each part is called in a refusal. */
export function readBack<T>(text: string, value: T, build: (value: T) => string, names: readonly string[]): T {
  let again: string;
  try {
    again = build(value);
  } catch (e) {
    throw e instanceof SealedHireError ? new SealedHireError('HIRE_LINE', e.field) : e;
  }
  if (again !== text) throw new SealedHireError('HIRE_LINE', differing(text, again, names));
  return value;
}
