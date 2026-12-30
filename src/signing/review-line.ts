/**
 * The line that a buyer signs for the review of a job. With the yes to the work of a sealed hire a review can go along: the phone then signs two texts with one
 * scan, each on its own. Whoever makes that request and the page that shows it both make the second text here, out of the first one and of the order.
 *
 * The backend and the website hold byte-identical copies (scripts/export-hire-texts.mjs).
 */
import { bad } from '../sealed-hire/format/fields.js';
import { jobRef, parseHireLine } from '../sealed-hire/format/lines.js';
import { HireTextError, ofHire } from './hire-v1.js';

/** Without words in `message` the line has none. */
export interface ReviewParams { agentVerusId: string; rating: number; message?: string; timestamp: number }

/** The line that a buyer signs for the review of a job. */
export function buildReviewMessage(p: ReviewParams & { jobHash: string }): string {
  return `J41-REVIEW|Agent:${p.agentVerusId}|Job:${p.jobHash}|Rating:${p.rating}|Msg:${p.message || ''}|Ts:${p.timestamp}|I submit this review for a completed job.`;
}

/** A review beside the yes to the work: one to five stars, and words, or '' for none. `isPublic`: everybody can read it, as of every hire that was paid in the open. Words are public always. */
export interface StepReview { rating: number; words: string; isPublic: boolean }
/** As many characters as Junction41 takes for the words of a review. */
const MOST_WORDS = 1000;

/** The text of that review. `text` is the yes to the work, `line` the order of its hire. Throws HireTextError: HIRE_VALUE (review) for what is no review, or stands beside another step. */
export function reviewOfStep(text: string, line: string, review: StepReview): string {
  return ofHire(() => {
    const [, ref, ts] = /^J41-COMPLETE\|Job:([0-9a-f]{64})\|Ts:(\d{1,12})\|/.exec(text) ?? bad('review');
    if (ref !== jobRef(line)) throw new HireTextError('HIRE_LINE', 'job');
    const { rating, words, isPublic } = review ?? {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof words !== 'string' || words.length > MOST_WORDS) return bad('review');
    if (typeof isPublic !== 'boolean' || (words && !isPublic)) return bad('review');
    return buildReviewMessage({ agentVerusId: parseHireLine(line).to, jobHash: ref, rating, message: words, timestamp: Number(ts) });
  });
}
