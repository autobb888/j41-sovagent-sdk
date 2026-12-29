/**
 * The signed lines of a sealed hire. Whoever signs a line builds it here; a text that somebody else built is never signed.
 *
 *   J41-JOB|v:2|From:|To:|Svc:|Terms:|HireNonce:|DescCommit:|Packet:|Amt:|Fee:|Pay:|PayTo:|SG-ToBuyer:|SG-ToSeller:|JobSig:
 *     |BuyerJobKey:|Wrap:|Data:|Deadline:|Ts:|<the sentence on paying>     signed by the buyer's VerusID
 *   J41-JOB|v:3|From:|To:|Svc:|Form:|Terms:|HireNonce: and on as in v:2    `Form:` says what the terms are made of; a listing that has
 *                                                                          become an offer can be hired only with this one
 *   J41-JOB|v:4|… as in v:3 to |Data:|Bounty:|Ask:|Helpers:|Deadline:      `Bounty:` is the hash of the line of the bounty that this hire is
 *                                                                          the award of. `Helpers:yes`: the sovagent may hire others for parts
 *                                                                          of the work, also where `Data:` says `3rdParty:no`. `Ask:` (a sealed
 *                                                                          question for data) is a place that nothing uses yet
 *                                                                          One of the three says something, otherwise it is a `v:3`
 *   J41-ACCEPT|v:2|<jobRef>|SellerJobSig:|SWrap:|Ts:                       signed by the seller's VerusID
 *   J41-DELIVER|v:2|<jobRef>|Delivery:|Ts:
 *   J41-DISPUTE|v:2|<jobRef>|Reason:|Ts:
 *   J41-KEYS-LOST|v:2|<jobRef>|Ts:                                         signed by the side that can't read the hire any more
 *
 * A line has only printable ASCII, and `|` stands only between two fields. So each field is where it is, and nothing that is
 * shown can look like something else. A listing's name may have any character: whatever isn't plain is written as %XX.
 * A line holds nothing of what the buyer or the seller writes, only hashes of the sealed bytes. How each value is written: fields.ts.
 */
import { SealedHireError } from './errors.js';
import { hashOf, utf8 } from './bytes.js';
import {
  address, bad, decodedName, encodedName, halves, hash, hashOrNothing, joined, listingFields, money, oneOf, ownMoney, PAY_FIRST, payAddress, readBack, readListing, readNothing, readSovguard,
  SENTENCE, sovguard, time, values, versionOf, type HireForm, type HireSovguard,
} from './fields.js';

export { HIRE_LINE_MAX, hireAmount, hireCurrency, type HireSovguard } from './fields.js';

export type HirePayment = 'prepay' | 'postpay' | 'split';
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
  /** The listing's name, exactly as on the chain; for an offer its `id`. */
  service: string;
  /** What `termsHash` is made of (HireForm): then it is a line `v:3`. Left out: `v:2`, which knows only an entry. */
  form?: HireForm;
  /**
   * bountyHash of the bounty that this hire is the award of. Where one of these three says something it is a line `v:4`, which needs `form` too, and
   * the others stand there as null, null and false. Where none does it is no `v:4`. A line that was read has all three or none.
   */
  bountyHash?: string | null;
  /** The hash of a sealed question for data. */
  askHash?: string | null;
  /** Whether the sovagent may hire others for parts of the work. Nobody else gets anything where `allowThirdParty` is false. */
  helpers?: boolean;
  /** listingTermsHash of the listing's entry as the buyer read it, or offerHash of the offer. Null only with the form `none`. */
  termsHash: string | null;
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

const PAYING: ReadonlyMap<string, string> = new Map([
  ['prepay', PAY_FIRST],
  ['postpay', 'I request this job and agree to pay upon delivery.'],
  ['split', 'I request this job and agree to split payment (50% upfront, 50% on delivery).'],
]);

/** Does one of the three say something? An order that says none of them is never a `v:4`: it would have two texts, and two numbers. */
const saysMore = (p: HireLineFacts): boolean => (p.bountyHash ?? null) !== null || (p.askHash ?? null) !== null || p.helpers === true;

function yesNo(field: string, v: unknown, otherwise: boolean): string {
  if (v !== undefined && typeof v !== 'boolean') return bad(field);
  return (v ?? otherwise) ? 'yes' : 'no';
}

function dataUse(use: HireDataUse = {}): string {
  const f = 'Data';
  return `Retain:${oneOf(f, use.retention ?? 'none', ['none', 'job-duration', '30-days'])},Train:${yesNo(f, use.allowTraining, false)}`
    + `,3rdParty:${yesNo(f, use.allowThirdParty, false)},DelAttest:${yesNo(f, use.requireDeletionAttestation, true)}`;
}

/** The fields of the line, each with its name. The last one has none in the line. */
function hireFields(p: HireLineFacts): Array<[name: string, value: string]> {
  const { form } = p;
  const hasMore = saysMore(p);
  const helpers = yesNo('Helpers', p.helpers, false);
  const isFirst = form === undefined && !hasMore;
  const coins = isFirst ? money : ownMoney;
  return [
    ['From', address('From', p.from)],
    ['To', address('To', p.to)],
    ...(isFirst ? [['Svc', encodedName(p.service)], ['Terms', hash('Terms', p.termsHash)]] as Array<[string, string]> : listingFields({ ...p, form: form as HireForm })),
    ['HireNonce', hash('HireNonce', p.hireNonce)],
    ['DescCommit', hash('DescCommit', p.descCommit)],
    ['Packet', hash('Packet', p.packetHash)],
    ['Amt', coins('Amt', p.amount, p.currency)],
    ['Fee', coins('Fee', p.fee, p.currency)],
    ['Pay', oneOf('Pay', p.payment, [...PAYING.keys()])],
    ['PayTo', payAddress('PayTo', p.payTo)],
    ['SG-ToBuyer', sovguard('SG-ToBuyer', p.sovguardToBuyer)],
    ['SG-ToSeller', sovguard('SG-ToSeller', p.sovguardToSeller)],
    ['JobSig', hash('JobSig', p.buyerSigKeyHash)],
    ['BuyerJobKey', hash('BuyerJobKey', p.buyerJobKeyId)],
    ['Wrap', hash('Wrap', p.wrapHash)],
    ['Data', dataUse(p.dataTerms)],
    ...(hasMore ? [
      ['Bounty', hashOrNothing('Bounty', p.bountyHash ?? null)], ['Ask', hashOrNothing('Ask', p.askHash ?? null)], ['Helpers', helpers],
    ] as Array<[string, string]> : []),
    ['Deadline', p.deadline === null ? '-' : p.deadline === 0 ? bad('Deadline') : time('Deadline', p.deadline)],
    ['Ts', time('Ts', p.ts)],
  ];
}

/** The line that the buyer signs for a sealed hire. */
export function buildHireLine(p: HireLineFacts): string {
  return joined('J41-JOB', saysMore(p) ? 'v:4' : p.form === undefined ? 'v:2' : 'v:3', hireFields(p), PAYING.get(p.payment));
}

const NAMES_2 = ['From', 'To', 'Svc', 'Terms', 'HireNonce', 'DescCommit', 'Packet', 'Amt', 'Fee', 'Pay', 'PayTo', 'SG-ToBuyer', 'SG-ToSeller',
  'JobSig', 'BuyerJobKey', 'Wrap', 'Data', 'Deadline', 'Ts'];
const NAMES_3 = NAMES_2.flatMap((name) => (name === 'Terms' ? ['Form', name] : [name]));
const NAMES_4 = NAMES_3.flatMap((name) => (name === 'Deadline' ? ['Bounty', 'Ask', 'Helpers', name] : [name]));
const NAMES: ReadonlyMap<string, readonly string[]> = new Map([['v:2', NAMES_2], ['v:3', NAMES_3], ['v:4', NAMES_4]]);
const DATA_USE = /^Retain:([^,]*),Train:(yes|no),3rdParty:(yes|no),DelAttest:(yes|no)$/;

/** What the line of a sealed hire says. Throws HIRE_LINE (with the field), HIRE_LINE_VERSION or HIRE_LINE_READABLE. */
export function parseHireLine(text: string): HireLine {
  if (typeof text === 'string' && text.startsWith('J41-JOB|To:')) throw new SealedHireError('HIRE_LINE_READABLE');
  const its = versionOf(text, 'J41-JOB');
  const version = NAMES.has(its) ? its : 'v:2';
  const names = NAMES.get(version)!;
  const parts = values(text, 'J41-JOB', version, [...names, '']);
  const v = (name: string): string => parts[names.indexOf(name)];
  const [amount, currency] = halves(v('Amt'));
  const [fee] = halves(v('Fee'));
  const use = DATA_USE.exec(v('Data'));
  if (!use) throw new SealedHireError('HIRE_LINE', 'Data');
  const line: HireLine = {
    from: v('From'), to: v('To'), ...(version !== 'v:2' ? readListing(v('Svc'), v('Form'), v('Terms')) : { service: decodedName(v('Svc')), termsHash: v('Terms') }),
    hireNonce: v('HireNonce'), descCommit: v('DescCommit'), packetHash: v('Packet'), amount, fee, currency,
    payment: v('Pay') as HirePayment, payTo: v('PayTo'), sovguardToBuyer: readSovguard(v('SG-ToBuyer')), sovguardToSeller: readSovguard(v('SG-ToSeller')),
    buyerSigKeyHash: v('JobSig'), buyerJobKeyId: v('BuyerJobKey'), wrapHash: v('Wrap'),
    dataTerms: { retention: use[1] as Required<HireDataUse>['retention'], allowTraining: use[2] === 'yes', allowThirdParty: use[3] === 'yes', requireDeletionAttestation: use[4] === 'yes' },
    ...(version === 'v:4' && { bountyHash: readNothing(v('Bounty')), askHash: readNothing(v('Ask')), helpers: v('Helpers') === 'yes' }),
    deadline: v('Deadline') === '-' ? null : Number(v('Deadline')), ts: Number(v('Ts')),
  };
  return readBack(text, line, buildHireLine, [...names, SENTENCE]);
}

/** What stands for a hire everywhere after it was signed: the SHA-256 of its line under a mark of its own, 64 hex digits. */
export function jobRef(line: string): string {
  parseHireLine(line);
  return hashOf(utf8('j41/v2/job-ref'), utf8(line));
}

/** What all later lines have in common: their kind, the job, up to two hashes, the time. */
function shortLine(kind: string, ref: string, fields: Array<[name: string, value: string]>, ts: number): string {
  return joined(kind, 'v:2', [['', hash('job', ref)], ...fields, ['Ts', time('Ts', ts)]]);
}

function readShort<T>(text: string, kind: string, names: string[], read: (v: string[]) => T, build: (value: T) => string): T {
  return readBack(text, read(values(text, kind, 'v:2', ['', ...names, 'Ts'])), build, ['job', ...names, 'Ts']);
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
