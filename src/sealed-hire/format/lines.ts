/**
 * The signed lines of a sealed hire. Whoever signs a line builds it here; a text that somebody else built is never signed.
 *
 *   J41-JOB|v:2|From:|To:|Svc:|Terms:|HireNonce:|DescCommit:|Packet:|Amt:|Fee:|Pay:|PayTo:|SG-ToBuyer:|SG-ToSeller:|JobSig:
 *     |BuyerJobKey:|Wrap:|Data:|Deadline:|Ts:|<the sentence on paying>     signed by the buyer's VerusID
 *   J41-ACCEPT|v:2|<jobRef>|SellerJobSig:|SWrap:|Ts:                       signed by the seller's VerusID
 *   J41-DELIVER|v:2|<jobRef>|Delivery:|Ts:
 *   J41-DISPUTE|v:2|<jobRef>|Reason:|Ts:
 *   J41-KEYS-LOST|v:2|<jobRef>|Ts:                                         signed by the side that can't read the hire any more
 *
 * A line has only printable ASCII, and `|` stands only between two fields. So each field is where it is, and nothing that is
 * shown can look like something else. A listing's name may have any character: whatever isn't plain is written as %XX.
 * A line holds nothing of what the buyer or the seller writes, only hashes of the sealed bytes.
 * Reading builds the line again and compares: there is one way to write each one.
 */
import { SealedHireError } from './errors.js';
import { concat, fromUtf8, hashOf, isHash, utf8 } from './bytes.js';

export type HirePayment = 'prepay' | 'postpay' | 'split';
/**
 * Whether a server of Junction41 reads what is sent to that side: 'j41', or null for none (`-` in the line). Whether they
 * have no SovGuard or one of their own isn't said to the other side.
 */
export type HireSovguard = 'j41' | null;

/** What a program may do with the buyer's data. What isn't named is as strict as it can be, as in today's hires. */
export interface HireDataUse {
  retention?: 'none' | 'job-duration' | '30-days';
  allowTraining?: boolean;
  allowThirdParty?: boolean;
  requireDeletionAttestation?: boolean;
}

export interface HireLineFacts {
  /** i-addresses, never names. */
  from: string;
  to: string;
  /** The listing's name, exactly as on the chain. */
  service: string;
  /** listingTermsHash of the listing's entry as the buyer read it. */
  termsHash: string;
  /** These six come from sealHirePacket. */
  hireNonce: string;
  descCommit: string;
  packetHash: string;
  buyerSigKeyHash: string;
  buyerJobKeyId: string;
  wrapHash: string;
  /** At most 8 decimals: a number with more is refused, not rounded. The fee is Junction41's part, in the same currency. */
  amount: number | string;
  fee: number | string;
  currency: string;
  payment: HirePayment;
  /** The exact address that is paid to. */
  payTo: string;
  sovguardToBuyer: HireSovguard;
  sovguardToSeller: HireSovguard;
  dataTerms?: HireDataUse;
  /** Unix time in seconds, or null for none. */
  deadline: number | null;
  /** Unix time in seconds. */
  ts: number;
}

/** A line that was read: amounts as they stand in it. */
export interface HireLine extends HireLineFacts {
  amount: string;
  fee: string;
  dataTerms: Required<HireDataUse>;
}

/** No line is longer: a name of 100 characters takes up to 1,200, everything else together less than 1,100. */
export const HIRE_LINE_MAX = 2300;

const PAYING: ReadonlyMap<string, string> = new Map([
  ['prepay', 'I request this job and agree to pay upfront before work begins.'],
  ['postpay', 'I request this job and agree to pay upon delivery.'],
  ['split', 'I request this job and agree to split payment (50% upfront, 50% on delivery).'],
]);
const SENTENCE = 'sentence on paying';
const NAME_MAX = 100;
const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
const PAY_ADDRESS = /^[A-Za-z0-9]{25,100}$/;
const CURRENCY = /^[\x21-\x7b\x7d\x7e]{1,20}$/;
const TIME = /^(?:0|[1-9]\d{0,14})$/;
const LONE_SURROGATE = /[\ud800-\udfff]/u;

function bad(field: string): never {
  throw new SealedHireError('HIRE_VALUE', field);
}

function matching(field: string, v: unknown, form: RegExp): string {
  return typeof v === 'string' && form.test(v) ? v : bad(field);
}

function hash(field: string, v: unknown): string {
  return isHash(v) ? v : bad(field);
}

function time(field: string, v: unknown): string {
  return typeof v === 'number' && TIME.test(String(v)) ? String(v) : bad(field);
}

function oneOf(field: string, v: unknown, allowed: readonly string[]): string {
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
const money = (field: string, amount: unknown, currency: unknown): string => `${decimal(field, amount)} ${hireCurrency(currency, field)}`;

function encodedName(v: unknown): string {
  if (typeof v !== 'string' || v === '' || LONE_SURROGATE.test(v) || [...v].length > NAME_MAX) return bad('Svc');
  let out = '';
  for (const b of utf8(v)) {
    out += b >= 0x20 && b <= 0x7e && b !== 0x25 && b !== 0x7c ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

function yesNo(field: string, v: unknown, otherwise: boolean): string {
  if (v !== undefined && typeof v !== 'boolean') return bad(field);
  return (v ?? otherwise) ? 'yes' : 'no';
}

function dataUse(use: HireDataUse = {}): string {
  const f = 'Data';
  return `Retain:${oneOf(f, use.retention ?? 'none', ['none', 'job-duration', '30-days'])},Train:${yesNo(f, use.allowTraining, false)}`
    + `,3rdParty:${yesNo(f, use.allowThirdParty, false)},DelAttest:${yesNo(f, use.requireDeletionAttestation, true)}`;
}

const sovguard = (field: string, v: unknown): string => (v === null ? '-' : oneOf(field, v, ['j41']));

/** The fields of the line, each with its name. The last one has none in the line. */
function hireFields(p: HireLineFacts): Array<[name: string, value: string]> {
  return [
    ['From', matching('From', p.from, I_ADDRESS)],
    ['To', matching('To', p.to, I_ADDRESS)],
    ['Svc', encodedName(p.service)],
    ['Terms', hash('Terms', p.termsHash)],
    ['HireNonce', hash('HireNonce', p.hireNonce)],
    ['DescCommit', hash('DescCommit', p.descCommit)],
    ['Packet', hash('Packet', p.packetHash)],
    ['Amt', money('Amt', p.amount, p.currency)],
    ['Fee', money('Fee', p.fee, p.currency)],
    ['Pay', oneOf('Pay', p.payment, [...PAYING.keys()])],
    ['PayTo', matching('PayTo', p.payTo, PAY_ADDRESS)],
    ['SG-ToBuyer', sovguard('SG-ToBuyer', p.sovguardToBuyer)],
    ['SG-ToSeller', sovguard('SG-ToSeller', p.sovguardToSeller)],
    ['JobSig', hash('JobSig', p.buyerSigKeyHash)],
    ['BuyerJobKey', hash('BuyerJobKey', p.buyerJobKeyId)],
    ['Wrap', hash('Wrap', p.wrapHash)],
    ['Data', dataUse(p.dataTerms)],
    ['Deadline', p.deadline === null ? '-' : p.deadline === 0 ? bad('Deadline') : time('Deadline', p.deadline)],
    ['Ts', time('Ts', p.ts)],
  ];
}

/** The line that the buyer signs for a sealed hire. */
export function buildHireLine(p: HireLineFacts): string {
  return ['J41-JOB', 'v:2', ...hireFields(p).map(([name, value]) => `${name}:${value}`), PAYING.get(p.payment)].join('|');
}

/** The values between the bars. `names` says how each one starts; an empty name is a value without one. */
function values(text: unknown, kind: string, names: readonly string[]): string[] {
  if (typeof text !== 'string' || text.length > HIRE_LINE_MAX || !text.startsWith(`${kind}|`)) throw new SealedHireError('HIRE_LINE', 'kind of text');
  const parts = text.split('|').slice(1);
  const version = parts.shift() ?? '';
  if (version !== 'v:2') throw /^v:\d+$/.test(version) ? new SealedHireError('HIRE_LINE_VERSION') : new SealedHireError('HIRE_LINE', 'v');
  names.forEach((name, i) => {
    if (parts[i] === undefined || (name && !parts[i].startsWith(`${name}:`))) throw new SealedHireError('HIRE_LINE', name || 'fields');
  });
  if (parts.length !== names.length) throw new SealedHireError('HIRE_LINE', 'fields');
  return parts.map((part, i) => (names[i] ? part.slice(names[i].length + 1) : part));
}

/** What `read` makes of a text, as long as `build` gives the same text for it again. */
function readBack<T>(text: string, value: T, build: (value: T) => string, fields: () => string): T {
  let again: string;
  try {
    again = build(value);
  } catch (e) {
    throw e instanceof SealedHireError ? new SealedHireError('HIRE_LINE', e.field) : e;
  }
  if (again !== text) throw new SealedHireError('HIRE_LINE', fields());
  return value;
}

/** The names of the fields that differ between two texts of the same number of fields. */
function differing(a: string, b: string, names: readonly string[]): string {
  const [x, y] = [a.split('|').slice(2), b.split('|').slice(2)];
  return names[x.findIndex((part, i) => part !== y[i])] || 'fields';
}

const HIRE_NAMES = ['From', 'To', 'Svc', 'Terms', 'HireNonce', 'DescCommit', 'Packet', 'Amt', 'Fee', 'Pay', 'PayTo', 'SG-ToBuyer', 'SG-ToSeller',
  'JobSig', 'BuyerJobKey', 'Wrap', 'Data', 'Deadline', 'Ts'];
const DATA_USE = /^Retain:([^,]*),Train:(yes|no),3rdParty:(yes|no),DelAttest:(yes|no)$/;

function decodedName(s: string): string {
  const bytes: Uint8Array[] = [];
  for (const m of s.matchAll(/%([0-9A-F]{2})|([^])/g)) bytes.push(m[1] ? Uint8Array.of(parseInt(m[1], 16)) : utf8(m[2]));
  return fromUtf8(concat(...bytes)) ?? '';
}

/** `1.5 VRSC` in its two halves. Anything else, and a fee in another currency, is found when the line is built again. */
function halves(s: string): [string, string] {
  const at = s.indexOf(' ');
  return at < 0 ? [s, ''] : [s.slice(0, at), s.slice(at + 1)];
}

const readSovguard = (s: string): HireSovguard => (s === '-' ? null : (s as HireSovguard));

/** What the line of a sealed hire says. Throws HIRE_LINE (with the field), HIRE_LINE_VERSION or HIRE_LINE_READABLE. */
export function parseHireLine(text: string): HireLine {
  if (typeof text === 'string' && text.startsWith('J41-JOB|To:')) throw new SealedHireError('HIRE_LINE_READABLE');
  const v = values(text, 'J41-JOB', [...HIRE_NAMES, '']);
  const [amount, currency] = halves(v[7]);
  const [fee] = halves(v[8]);
  const use = DATA_USE.exec(v[16]);
  if (!use) throw new SealedHireError('HIRE_LINE', 'Data');
  const line: HireLine = {
    from: v[0], to: v[1], service: decodedName(v[2]), termsHash: v[3], hireNonce: v[4], descCommit: v[5], packetHash: v[6], amount, fee, currency,
    payment: v[9] as HirePayment, payTo: v[10], sovguardToBuyer: readSovguard(v[11]), sovguardToSeller: readSovguard(v[12]),
    buyerSigKeyHash: v[13], buyerJobKeyId: v[14], wrapHash: v[15],
    dataTerms: { retention: use[1] as Required<HireDataUse>['retention'], allowTraining: use[2] === 'yes', allowThirdParty: use[3] === 'yes', requireDeletionAttestation: use[4] === 'yes' },
    deadline: v[17] === '-' ? null : Number(v[17]), ts: Number(v[18]),
  };
  return readBack(text, line, buildHireLine, () => differing(text, buildHireLine(line), [...HIRE_NAMES, SENTENCE]));
}

/** What stands for a hire everywhere after it was signed: the SHA-256 of its line under a mark of its own, 64 hex digits. */
export function jobRef(line: string): string {
  parseHireLine(line);
  return hashOf(utf8('j41/v2/job-ref'), utf8(line));
}

/** What all later lines have in common: their kind, the job, up to two hashes, the time. */
function shortLine(kind: string, ref: string, fields: Array<[name: string, value: string]>, ts: number): string {
  return [kind, 'v:2', hash('job', ref), ...fields.map(([name, value]) => `${name}:${value}`), `Ts:${time('Ts', ts)}`].join('|');
}

function readShort<T>(text: string, kind: string, names: string[], read: (v: string[]) => T, build: (value: T) => string): T {
  const all = ['', ...names, 'Ts'];
  const value = read(values(text, kind, all));
  return readBack(text, value, build, () => differing(text, build(value), ['job', ...names, 'Ts']));
}

export interface AcceptLine {
  /** jobRef of the hire's line. */
  ref: string;
  sellerSigKeyHash: string;
  swrapHash: string;
  ts: number;
}

/** The line that the seller signs with their VerusID when they take the hire. */
export function buildAccept(p: AcceptLine): string {
  return shortLine('J41-ACCEPT', p.ref, [['SellerJobSig', hash('SellerJobSig', p.sellerSigKeyHash)], ['SWrap', hash('SWrap', p.swrapHash)]], p.ts);
}
export function parseAccept(text: string): AcceptLine {
  return readShort(text, 'J41-ACCEPT', ['SellerJobSig', 'SWrap'], (v) => ({ ref: v[0], sellerSigKeyHash: v[1], swrapHash: v[2], ts: Number(v[3]) }), buildAccept);
}

export interface DeliverLine {
  ref: string;
  /** hireFrameHash of the sealed `delivery` message. */
  delivery: string;
  ts: number;
}

export function buildDeliver(p: DeliverLine): string {
  return shortLine('J41-DELIVER', p.ref, [['Delivery', hash('Delivery', p.delivery)]], p.ts);
}
export function parseDeliver(text: string): DeliverLine {
  return readShort(text, 'J41-DELIVER', ['Delivery'], (v) => ({ ref: v[0], delivery: v[1], ts: Number(v[2]) }), buildDeliver);
}

export interface DisputeLine {
  ref: string;
  /** The `commit` of the sealed `dispute_reason` message, or null for none. */
  reason: string | null;
  ts: number;
}

export function buildDispute(p: DisputeLine): string {
  return shortLine('J41-DISPUTE', p.ref, [['Reason', p.reason === null ? '-' : hash('Reason', p.reason)]], p.ts);
}
export function parseDispute(text: string): DisputeLine {
  return readShort(text, 'J41-DISPUTE', ['Reason'], (v) => ({ ref: v[0], reason: v[1] === '-' ? null : v[1], ts: Number(v[2]) }), buildDispute);
}

export interface KeysLostLine {
  ref: string;
  ts: number;
}

/** One side can't read the hire any more. It counts for good, so it is signed only when the keys are really gone. */
export function buildKeysLost(p: KeysLostLine): string {
  return shortLine('J41-KEYS-LOST', p.ref, [], p.ts);
}
export function parseKeysLost(text: string): KeysLostLine {
  return readShort(text, 'J41-KEYS-LOST', [], (v) => ({ ref: v[0], ts: Number(v[1]) }), buildKeysLost);
}
