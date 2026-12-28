/**
 * How the seller answered a dispute: what Junction41 shows of it, held against what the seller signed and what they wrote in the hire. Only
 * where these fit does anything follow from it. It runs in a browser too.
 *
 * In a hire with signed steps the signed text names the numbers and the words. Before that it names only what was decided, and the numbers
 * stand in the first line of the words.
 */
import { hireAmount } from '../sealed-hire/format/fields.js';
import { readDisputeAnswerV1, stepHash } from '../signing/steps-v1.js';
import type { DisputeView } from './places.js';
import { sameCurrency } from './price.js';

export type AnswerAction = 'refund' | 'rework' | 'rejected';
/** `reworkCost` '0': for nothing. `currency` null: not named. */
export interface AnswerSaid { action: AnswerAction; refundPercent: number | null; reworkCost: string | null; currency: string | null }

/** The first line of the words of an answer, as a seller's program writes it. Null where it says none of these. */
export function answerHead(text: string): AnswerSaid | null {
  const [head] = String(text).split('\n');
  const percent = /^Refund: (\d{1,3}(?:\.\d{1,2})?) %\.$/.exec(head)?.[1];
  if (percent !== undefined) return { action: 'refund', refundPercent: Number(percent), reworkCost: null, currency: null };
  const cost = /^Rework for (\d{1,12}(?:\.\d{1,8})?) (\S{1,64})\.$/.exec(head);
  if (cost) return { action: 'rework', refundPercent: null, reworkCost: cost[1], currency: cost[2] };
  if (head === 'Rework at no cost.') return { action: 'rework', refundPercent: null, reworkCost: '0', currency: null };
  return head === 'The dispute is rejected.' ? { action: 'rejected', refundPercent: null, reworkCost: null, currency: null } : null;
}

export interface SignedAnswer {
  action: AnswerAction | null;
  /** The numbers that were signed, where the text names them. */
  said: AnswerSaid | null;
  /** The `commit` of the words that it names. */
  words: string | null;
  /** What a yes to it names; null where its text has no numbers. */
  line: string | null;
}
/** What a seller signed as their answer in the hire `ref`. One that can't be read, or that is another hire's, decides nothing. */
export function readSignedAnswer(ref: string, text: string): SignedAnswer {
  const none = { action: null, said: null, words: null, line: null };
  if (text.startsWith(`J41-DISPUTE-RESPOND|Job:${ref}|`)) {
    const action = /\|Action:(refund|rework|rejected)\|/.exec(text)?.[1] as AnswerAction | undefined;
    return { ...none, action: action ?? null };
  }
  try {
    const { ref: its, action, percent, amount, currency, wordsHash } = readDisputeAnswerV1(text);
    if (its !== ref) return none;
    return { action, said: { action, refundPercent: percent, reworkCost: action === 'rework' ? amount : null, currency: currency || null }, words: wordsHash, line: stepHash(text) };
  } catch {
    return none;
  }
}

/** Money back, or work again for a price: that is the word of whoever is paid. One that can't be read could be one. */
export function costsOwner(text: string): boolean {
  if (text.startsWith('J41-DISPUTE-RESPOND|')) return !/\|Action:(?:rework|rejected)\|/.test(text);
  try { const { action, amount } = readDisputeAnswerV1(text); return action === 'refund' || Number(amount ?? 0) > 0; } catch { return true; }
}

/** The answer in the hire's log, with its place. `isOwners`: signed by the owner that somebody runs the seller for. */
export interface AnswerInHire extends SignedAnswer { no: number; isOwners: boolean }
/** Words of the kind dispute_response, in their order. */
export interface AnswerWords { no: number; commit: string; text: string }

export type AnswerFault =
  | 'HIRE_ANSWER_UNPROVEN' // the seller signed no answer
  | 'HIRE_ANSWER_DIFFERS' // they signed or wrote something else
  | 'HIRE_ANSWER_WORDLESS'; // no numbers were signed and none written

export type AnswerStands = AnswerSaid & { code: AnswerFault | null; line: string | null };

const same = (a: unknown, b: unknown): boolean => { try { return hireAmount(a as string) === hireAmount(b as string); } catch { return false; } };

/**
 * The answer that Junction41 shows. `code` null: the numbers are the seller's own. `answers` and `words` are the seller's, with their signatures
 * checked. `payTo` and `currency` are of the order's line. Null while the dispute waits for an answer.
 */
export function answerStands(shown: DisputeView, { answers, words, seller, payTo, currency }: { answers: readonly AnswerInHire[]; words: readonly AnswerWords[]; seller: string; payTo: string; currency: string }): AnswerStands | null {
  const { action } = shown;
  if (action !== 'refund' && action !== 'rework' && action !== 'rejected') return null;
  const is: AnswerSaid = { action, refundPercent: action === 'refund' ? Number(shown.refund_percent) : null, reworkCost: null, currency };
  const no = (code: AnswerFault): AnswerStands => ({ ...is, code, line: null });
  if (action === 'rework') {
    try { is.reworkCost = hireAmount(shown.rework_cost ?? 0); } catch { return no('HIRE_ANSWER_DIFFERS'); }
  }
  const fits = (said: AnswerSaid): boolean => said.action === action && (action === 'rejected' || (action === 'refund' ? said.refundPercent === is.refundPercent
    : same(said.reworkCost, is.reworkCost) && (said.currency === null || sameCurrency(said.currency, currency))));

  const at = answers.length - 1;
  const answer = answers[at];
  if (!answer) return no('HIRE_ANSWER_UNPROVEN');
  if (answer.action !== action) return no('HIRE_ANSWER_DIFFERS');
  // What an unsigned number says isn't its owner's word.
  if (!answer.said && payTo.startsWith('i') && payTo !== seller && !answer.isOwners && Number(is.reworkCost ?? 0) > 0) return no('HIRE_ANSWER_DIFFERS');
  if (answer.said && !fits(answer.said)) return no('HIRE_ANSWER_DIFFERS');
  const its = answer.said ? words.find((w) => w.commit === answer.words) : words.filter((w) => w.no < answer.no && w.no > (answers[at - 1]?.no ?? 0)).at(-1);
  if (!its && !answer.said) return no('HIRE_ANSWER_WORDLESS');
  const head = its ? answerHead(its.text) : null;
  if (its && !(head && fits(head))) return no('HIRE_ANSWER_DIFFERS');
  return { ...is, code: null, line: answer.line };
}
