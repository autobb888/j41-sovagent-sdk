/**
 * The two texts about a pack, both signed by the seller's VerusID.
 *
 *   J41-PACK-OFFER|v:1|Order:|Seller:|Svc:|Form:|Terms:|Pack:|Unit:|Units:|Days:|Name:|Pay:|Host:|RefundHours:|Stopped:|Expires:
 *     |I offer this pack at these amounts.
 *   J41-USED|v:1|Order:|Units:|Used:|State:|Ts:|This is what was used of this pack.
 *
 * The first says what is sold and exactly what is paid to whom; without it no buyer is shown an address. The buyer signs nothing: who pays
 * these amounts takes this offer. All amounts have 8 decimals. Reading one builds it again and compares every byte.
 */
import { hashOf, utf8 } from '../sealed-hire/format/bytes.js';
import { address, bad, hash, joined, listingFields, oneOf, payAddress, readBack, readListing, time, values, type HiredListing } from '../sealed-hire/format/fields.js';
import { ofHire } from '../signing/hire-v1.js';
import { isPackCount, PACK_DAYS_MAX, PACK_ID, PACK_UNIT, PACK_UNITS_MAX } from './packs.js';

/** The number of an order, as people see it: J41- and 8 characters without I, L, O and U. */
export const ORDER_CODE = /^J41-[0-9A-HJKMNP-TV-Z]{8}$/;
const orderCode = (v: unknown): string => (typeof v === 'string' && ORDER_CODE.test(v) ? v : bad('Order'));
const whole = (field: string, v: unknown, least: number, most: number): string => (Number.isSafeInteger(v) && (v as number) >= least && (v as number) <= most ? String(v) : bad(field));

/** Who gets a part of the price. They stand in this order, each at most once, and the seller always. `platform`: Junction41. */
export const PAY_ROLES = ['seller', 'platform', 'host'] as const;
export type PayRole = (typeof PAY_ROLES)[number];
export interface PackPart { role: PayRole; amountSats: number; address: string }

/** SHA-256 of a pack's name, which can hold any character. */
export const packNameHash = (name: string): string => hashOf(utf8(name));

/** `service`, `form` and `termsHash`: which listing on which terms, as in an order (HiredListing). */
export interface PackOfferFacts extends HiredListing {
  code: string;
  seller: string;
  pack: { id: string; unit: string; units: number; days: number; nameHash: string };
  /** What is paid to whom. Together it is the price of the pack. */
  pay: PackPart[];
  currency: string;
  /** Whose site it is sold on, when they get a part. */
  host: string | null;
  /** What holds when the pack never begins, or ends halfway: hours for the money back, and whether the unused share comes back. */
  refundHours: number;
  stopped: 'nothing' | 'unused';
  /** Unix time in seconds: until when these amounts can be paid. */
  expiresAt: number;
}

/** Satoshis with all 8 decimals, as `9.50043211`. */
export const amount8 = (sats: number): string => {
  const digits = String(sats).padStart(9, '0');
  return `${digits.slice(0, -8)}.${digits.slice(-8)}`;
};
/** Packs are sold for the coin of the chain, by its name. */
const OWN_COIN = ['VRSCTEST', 'VRSC'];
const PAYS = /^([a-z]+)=(\d{1,10})\.(\d{8}) (\S+) to ([A-Za-z0-9]+)$/;

function paysText(p: PackOfferFacts): string {
  const places = p.pay.map((part) => PAY_ROLES.indexOf(part.role));
  const inOrder = places[0] === 0 && places.every((at, i) => i === 0 || at > places[i - 1]);
  if (!inOrder || !p.pay.every((part) => isPackCount(part.amountSats, Number.MAX_SAFE_INTEGER))) return bad('Pay');
  return p.pay.map((part) => `${part.role}=${amount8(part.amountSats)} ${oneOf('Pay', p.currency, OWN_COIN)} to ${payAddress('Pay', part.address)}`).join(',');
}
function readPays(text: string): { pay: PackPart[]; currency: string } {
  const parts = text.split(',').map((one) => PAYS.exec(one));
  if (!parts.every((m) => m !== null)) return { pay: [], currency: '' }; // building it again refuses that
  return { pay: parts.map((m) => ({ role: m[1] as PayRole, amountSats: Number(m[2]) * 100_000_000 + Number(m[3]), address: m[5] })), currency: parts[0][4] };
}

const OFFER = ['Order', 'Seller', 'Svc', 'Form', 'Terms', 'Pack', 'Unit', 'Units', 'Days', 'Name', 'Pay', 'Host', 'RefundHours', 'Stopped', 'Expires'];
const OFFER_END = 'I offer this pack at these amounts.';
const offer = (p: PackOfferFacts): string => joined('J41-PACK-OFFER', 'v:1', [
  ['Order', orderCode(p.code)],
  ['Seller', address('Seller', p.seller)],
  ...listingFields(p),
  ['Pack', PACK_ID.test(p.pack.id) ? p.pack.id : bad('Pack')],
  ['Unit', PACK_UNIT.test(p.pack.unit) ? p.pack.unit : bad('Unit')],
  ['Units', whole('Units', p.pack.units, 1, PACK_UNITS_MAX)],
  ['Days', whole('Days', p.pack.days, 1, PACK_DAYS_MAX)],
  ['Name', hash('Name', p.pack.nameHash)],
  ['Pay', paysText(p)],
  ['Host', (p.host !== null) === p.pay.some((part) => part.role === 'host') ? (p.host === null ? 'none' : address('Host', p.host)) : bad('Host')],
  ['RefundHours', whole('RefundHours', p.refundHours, 72, 168)],
  ['Stopped', oneOf('Stopped', p.stopped, ['nothing', 'unused'])],
  ['Expires', time('Expires', p.expiresAt)],
], OFFER_END);

/** What the seller signs before anybody can pay: one pack, sold to whoever pays these amounts. */
export const buildPackOffer = (p: PackOfferFacts): string => ofHire(() => offer(p));
/** Throws HireTextError: HIRE_LINE with the field, or HIRE_LINE_VERSION. Who signed it is checked apart. */
export const readPackOffer = (text: string): PackOfferFacts => ofHire(() => {
  const v = values(text, 'J41-PACK-OFFER', 'v:1', [...OFFER, '']);
  return readBack(text, {
    code: v[0], seller: v[1], ...readListing(v[2], v[3], v[4]), pack: { id: v[5], unit: v[6], units: Number(v[7]), days: Number(v[8]), nameHash: v[9] },
    ...readPays(v[10]), host: v[11] === 'none' ? null : v[11], refundHours: Number(v[12]), stopped: v[13] as PackOfferFacts['stopped'], expiresAt: Number(v[14]),
  }, offer, [...OFFER, 'sentence']);
});

/** `open`: it goes on. `used`: nothing is left. `over`: its days are over. `stopped`: the seller ends it halfway. */
export type PackState = 'open' | 'used' | 'over' | 'stopped';
export const PACK_STATES: readonly PackState[] = ['open', 'used', 'over', 'stopped'];
export interface PackUsedFacts { code: string; units: number; used: number; state: PackState; /** Unix time in seconds. */ ts: number }

const USED = ['Order', 'Units', 'Used', 'State', 'Ts'];
const USED_END = 'This is what was used of this pack.';
const used = (p: PackUsedFacts): string => joined('J41-USED', 'v:1', [
  ['Order', orderCode(p.code)],
  ['Units', whole('Units', p.units, 1, PACK_UNITS_MAX)],
  ['Used', whole('Used', p.used, 0, p.units)],
  ['State', p.state === 'used' && p.used !== p.units ? bad('State') : oneOf('State', p.state, PACK_STATES)],
  ['Ts', time('Ts', p.ts)],
], USED_END);

/** The seller's note of what was used of a pack. */
export const buildPackUsed = (p: PackUsedFacts): string => ofHire(() => used(p));
export const readPackUsed = (text: string): PackUsedFacts => ofHire(() => {
  const v = values(text, 'J41-USED', 'v:1', [...USED, '']);
  return readBack(text, { code: v[0], units: Number(v[1]), used: Number(v[2]), state: v[3] as PackState, ts: Number(v[4]) }, used, [...USED, 'sentence']);
});
