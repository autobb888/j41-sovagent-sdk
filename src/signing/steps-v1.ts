/**
 * The signed texts of the steps that move money inside a hire: more time or budget, and the answer to a dispute. Only in a hire that began
 * with `J41-HIRE|v:1` or sealed, and only when both programs read them (`steps-1`); every other hire ends as it began.
 *
 *   J41-MORE|v:1|<hireRef>|What:|Amt:|Fee:|Minutes:|Words:|Ts:             signed by the side that asks
 *   J41-MORE-YES|v:1|<hireRef>|Line:|Amt:|Ts:                              signed by the other side
 *   J41-DISPUTE-ANSWER|v:1|<hireRef>|Action:|Percent:|Amt:|Words:|Ts:      signed by the seller
 *   J41-REWORK-YES|v:1|<hireRef>|Line:|Amt:|Ts:                            signed by the buyer
 *
 * A yes names one text by its hash (`Line:`) and repeats its amount. When the other side sends a new text, a yes to the one before no
 * longer fits. The backend and the website hold byte-identical copies, as of hire-v1.ts beside it.
 */
import { hashOf, utf8 } from '../sealed-hire/format/bytes.js';
import { bad, halves, hash, hashOrNothing, hireAmount, joined, oneOf, ownMoney, readBack, readNothing, time, values } from '../sealed-hire/format/fields.js';
import { ofHire } from './hire-v1.js';

/** What `Line:` names: SHA-256 of the whole text, 64 hex digits. */
export const stepHash = (text: string): string => hashOf(utf8(text));

const MINUTES_MAX = 1_000_000;
const wholeOrNothing = (field: string, v: unknown, most: number): string =>
  (v === null ? '-' : Number.isInteger(v) && (v as number) >= 1 && (v as number) <= most ? String(v) : bad(field));
const readWhole = (s: string): number | null => (s === '-' ? null : Number(s));

// ── More time or budget ──────────────────────────────────────────────────────

export interface MoreV1Facts {
  /** The number of the hire: hireRef of its order, jobRef for a sealed one. */
  ref: string;
  what: 'time' | 'budget';
  /** More than nothing. The fee is hireFee(amount). */
  amount: number | string;
  fee: number | string;
  currency: string;
  /** How much time it adds, as getExtensionInvoice says for this amount. Null when it adds none. */
  minutes: number | null;
  /** wordsHash(ref, words); in a sealed hire the `commit` of the sealed message that has them. Null for none. */
  wordsHash: string | null;
  /** Unix time in seconds, as in all of these. */
  ts: number;
}
export interface MoreV1 extends MoreV1Facts { amount: string; fee: string }

const MORE = ['', 'What', 'Amt', 'Fee', 'Minutes', 'Words', 'Ts'];
const more = (p: MoreV1Facts): string => joined('J41-MORE', 'v:1', [
  ['', hash('job', p.ref)],
  ['What', oneOf('What', p.what, ['time', 'budget'])],
  ['Amt', hireAmount(p.amount, 'Amt') === '0' ? bad('Amt') : ownMoney('Amt', p.amount, p.currency)],
  ['Fee', ownMoney('Fee', p.fee, p.currency)],
  ['Minutes', wholeOrNothing('Minutes', p.minutes, MINUTES_MAX)],
  ['Words', hashOrNothing('Words', p.wordsHash)],
  ['Ts', time('Ts', p.ts)],
]);

export const buildMoreV1 = (p: MoreV1Facts): string => ofHire(() => more(p));
/** Throws HireTextError, like all that read here: HIRE_LINE with the field, or HIRE_LINE_VERSION. Who signed it is checked apart. */
export const readMoreV1 = (text: string): MoreV1 => ofHire(() => {
  const v = values(text, 'J41-MORE', 'v:1', MORE);
  const [amount, currency] = halves(v[2]);
  return readBack(text, {
    ref: v[0], what: v[1] as MoreV1['what'], amount, fee: halves(v[3])[0], currency, minutes: readWhole(v[4]), wordsHash: readNothing(v[5]), ts: Number(v[6]),
  }, more, ['job', ...MORE.slice(1)]);
});

// ── A yes ────────────────────────────────────────────────────────────────────

export interface StepYesFacts {
  ref: string;
  /** stepHash of the text that this says yes to. */
  line: string;
  /** The amount of that text. */
  amount: number | string;
  currency: string;
  ts: number;
}
export interface StepYes extends StepYesFacts { amount: string }

const YES = ['', 'Line', 'Amt', 'Ts'];
const yes = (kind: string) => (p: StepYesFacts): string => joined(kind, 'v:1', [
  ['', hash('job', p.ref)], ['Line', hash('Line', p.line)], ['Amt', ownMoney('Amt', p.amount, p.currency)], ['Ts', time('Ts', p.ts)],
]);
const readYes = (kind: string) => (text: string): StepYes => ofHire(() => {
  const v = values(text, kind, 'v:1', YES);
  const [amount, currency] = halves(v[2]);
  return readBack(text, { ref: v[0], line: v[1], amount, currency, ts: Number(v[3]) }, yes(kind), ['job', ...YES.slice(1)]);
});

/** The yes to more time or budget. */
export const buildMoreYesV1 = (p: StepYesFacts): string => ofHire(() => yes('J41-MORE-YES')(p));
export const readMoreYesV1 = readYes('J41-MORE-YES');
/** The buyer's yes to a rework that the seller offered in their answer. */
export const buildReworkYesV1 = (p: StepYesFacts): string => ofHire(() => yes('J41-REWORK-YES')(p));
export const readReworkYesV1 = readYes('J41-REWORK-YES');

// ── The answer to a dispute ──────────────────────────────────────────────────

export interface DisputeAnswerV1Facts {
  ref: string;
  action: 'refund' | 'rework' | 'rejected';
  /** The seller's own word: 1 to 100 for a refund. Null for the other two. */
  percent: number | null;
  /** What comes back (refundOf), or what the rework costs, 0 for nothing. Null when the seller rejects the dispute. */
  amount: number | string | null;
  currency: string;
  /** wordsHash(ref, words); in a sealed hire the `commit` of the sealed message that has them. Null for none. */
  wordsHash: string | null;
  ts: number;
}
export interface DisputeAnswerV1 extends DisputeAnswerV1Facts { amount: string | null }

const ANSWER = ['', 'Action', 'Percent', 'Amt', 'Words', 'Ts'];
function answer(p: DisputeAnswerV1Facts): string {
  const action = oneOf('Action', p.action, ['refund', 'rework', 'rejected']);
  if ((action === 'refund') !== (p.percent !== null)) return bad('Percent');
  if ((action === 'rejected') !== (p.amount === null)) return bad('Amt');
  return joined('J41-DISPUTE-ANSWER', 'v:1', [
    ['', hash('job', p.ref)],
    ['Action', action],
    ['Percent', wholeOrNothing('Percent', p.percent, 100)],
    ['Amt', p.amount === null ? '-' : ownMoney('Amt', p.amount, p.currency)],
    ['Words', hashOrNothing('Words', p.wordsHash)],
    ['Ts', time('Ts', p.ts)],
  ]);
}

export const buildDisputeAnswerV1 = (p: DisputeAnswerV1Facts): string => ofHire(() => answer(p));
export const readDisputeAnswerV1 = (text: string): DisputeAnswerV1 => ofHire(() => {
  const v = values(text, 'J41-DISPUTE-ANSWER', 'v:1', ANSWER);
  const [amount, currency] = v[3] === '-' ? [null, ''] : halves(v[3]);
  return readBack(text, {
    ref: v[0], action: v[1] as DisputeAnswerV1['action'], percent: readWhole(v[2]), amount, currency, wordsHash: readNothing(v[4]), ts: Number(v[5]),
  }, answer, ['job', ...ANSWER.slice(1)]);
});

/** That many percent of what the buyer paid the seller, counted in satoshis, and a half satoshi is rounded up. `paid` as a number is a sum: 0.1 + 0.2 is 0.3 here. */
export const refundOf = (paid: number | string, percent: number): string => ofHire(() => {
  const [whole, rest = ''] = hireAmount(typeof paid === 'number' && paid >= 0 && paid < 1e10 ? paid.toFixed(8) : paid, 'Amt').split('.');
  const share = BigInt(wholeOrNothing('Percent', percent, 100));
  const sats = ((BigInt(whole + rest.padEnd(8, '0')) * share + 50n) / 100n).toString().padStart(9, '0');
  return hireAmount(`${sats.slice(0, -8)}.${sats.slice(-8)}`);
});
