/**
 * The line that a buyer signs for a hire (J41-JOB), and those of the reviews. The buyer's program builds them itself and
 * signs only what it built; the seller's program reads the signed line. The bytes are those of Junction41
 * (generateJobRequestMessage in its src/api/routes/jobs.ts): test/fixtures/hire-line-vectors.json is made with that function.
 */

export type PaymentTerms = 'prepay' | 'postpay' | 'split';

export interface HireDataTerms {
  retention?: 'none' | 'job-duration' | '30-days';
  allowTraining?: boolean;
  allowThirdParty?: boolean;
  requireDeletionAttestation?: boolean;
}

export interface JobRequestParams {
  /** The seller as it goes to Junction41, an i-address or a name: it stands in the line unchanged. */
  sellerVerusId: string;
  description: string;
  amount: number | string;
  currency: string;
  /** Unix time in seconds. */
  timestamp: number;
  deadline?: string;
  /** Say it. Left out is yes in the line, because Junction41 and every SDK before 2.21 read it so. */
  sovguardEnabled?: boolean;
  /** Junction41's part. Without it: 5% of the amount. */
  fee?: number | string;
  /** What isn't named is as strict as it can be: kept for no time, no training, no third parties, and proof of deletion. */
  dataTerms?: HireDataTerms;
  paymentTerms?: PaymentTerms;
  /** The hash of what is bought, for data. */
  datasetTermsHash?: string;
}

/** A line that was read. Amount and fee are as they stand in it, with four decimals. */
export interface JobRequest extends JobRequestParams {
  amount: string;
  fee: string;
  sovguardEnabled: boolean;
  dataTerms: Required<HireDataTerms>;
  paymentTerms: PaymentTerms;
}

const FEE_RATE = 0.05;
/** Junction41 takes at most 2,000 characters of description, and 100 of a deadline. */
const LINE_MAX = 10_000;
const PAYING: Record<PaymentTerms, string> = {
  prepay: 'I request this job and agree to pay upfront before work begins.',
  postpay: 'I request this job and agree to pay upon delivery.',
  split: 'I request this job and agree to split payment (50% upfront, 50% on delivery).',
};
const yesNo = (is: boolean | undefined) => (is ? 'yes' : 'no');

/** The line in its pieces, each with the name of what it says. */
function pieces(p: JobRequestParams): Array<[field: string, text: string]> {
  const { retention, allowTraining, allowThirdParty, requireDeletionAttestation } = p.dataTerms ?? {};
  const terms = p.paymentTerms ?? 'prepay';
  const amount = Number(p.amount);
  const fee = p.fee === undefined ? amount * FEE_RATE : Number(p.fee);
  return [
    ['kind of text', 'J41-JOB'],
    ['seller', `|To:${p.sellerVerusId}`],
    ['description', `|Desc:${p.description}`],
    ['amount', `|Amt:${amount.toFixed(4)}`],
    ['currency', ` ${p.currency}`],
    ['fee', `|Fee:${fee.toFixed(4)}`],
    ['currency', ` ${p.currency}`],
    ['payment terms', `|Pay:${terms}`],
    ['SovGuard', `|SovGuard:${yesNo(p.sovguardEnabled !== false)}`],
    ['retention', `|Retain:${retention || 'none'}`],
    ['training', `|Train:${yesNo(allowTraining)}`],
    ['third parties', `|3rdParty:${yesNo(allowThirdParty)}`],
    ['proof of deletion', `|DelAttest:${yesNo(requireDeletionAttestation !== false)}`],
    ['dataset terms', p.datasetTermsHash ? `|DataFilter:${p.datasetTermsHash}` : ''],
    ['deadline', `|Deadline:${p.deadline || 'None'}`],
    ['time', `|Ts:${p.timestamp}`],
    ['sentence on paying', `|${PAYING[terms]}`],
  ];
}

/** The line that the buyer signs for this hire. */
export function buildJobRequestMessage(params: JobRequestParams): string {
  return pieces(params).map(([, text]) => text).join('');
}

const FACTS = new RegExp('\\|Amt:(?<amount>\\d+\\.\\d{4}) (?<currency>[^|]+)\\|Fee:(?<fee>[^ |]+) [^|]+\\|Pay:(?<paymentTerms>prepay|postpay|split)\\|SovGuard:(?<sovGuard>yes|no)'
  + '\\|Retain:(?<retention>none|job-duration|30-days)\\|Train:(?<train>yes|no)\\|3rdParty:(?<thirdParty>yes|no)\\|DelAttest:(?<deletion>yes|no)(?:\\|DataFilter:(?<datasetTermsHash>[0-9a-f]{64}))?\\|Deadline:');
const BEFORE_FACTS = /^J41-JOB\|To:([^|]+)\|Desc:([^]*)$/;
/** A deadline has at most 100 characters, and the facts more than that. */
const AFTER_FACTS = /^([^]{1,100})\|Ts:(\d+(?:\.\d+)?)\|[^|]+$/;

/**
 * What the line of a hire says, or null when it isn't one. The description is free text and could hold a set of facts of
 * its own. That set comes first then, and what follows it is no deadline: nobody can say which one was meant, and the line
 * isn't read. A line that is read gives, built again, the same bytes.
 */
export function parseJobRequestMessage(text: unknown): JobRequest | null {
  if (typeof text !== 'string' || text.length > LINE_MAX) return null;
  const facts = FACTS.exec(text);
  if (!facts?.groups) return null;
  const before = BEFORE_FACTS.exec(text.slice(0, facts.index));
  const after = AFTER_FACTS.exec(text.slice(facts.index + facts[0].length));
  if (!before || !after) return null;
  const { amount, currency, fee, paymentTerms, sovGuard, retention, train, thirdParty, deletion, datasetTermsHash } = facts.groups;
  const read: JobRequest = {
    sellerVerusId: before[1], description: before[2], amount, currency, fee,
    paymentTerms: paymentTerms as PaymentTerms, sovguardEnabled: sovGuard === 'yes',
    dataTerms: {
      retention: retention as HireDataTerms['retention'] & string, allowTraining: train === 'yes', allowThirdParty: thirdParty === 'yes', requireDeletionAttestation: deletion === 'yes',
    },
    ...(datasetTermsHash ? { datasetTermsHash } : {}), ...(after[1] === 'None' ? {} : { deadline: after[1] }), timestamp: Number(after[2]),
  };
  return Number(fee) >= 0 && buildJobRequestMessage(read) === text ? read : null;
}

/** What a line says otherwise than our own, in words, or null when both are the same. */
export function jobRequestDifference(ours: string, theirs: unknown): string | null {
  if (theirs === ours) return null;
  const mine = parseJobRequestMessage(ours);
  const other = parseJobRequestMessage(theirs);
  if (mine && other) {
    const said = pieces(other);
    return [...new Set(pieces(mine).filter(([, text], i) => text !== said[i][1]).map(([field]) => field))].join(', ');
  }
  // Theirs can't be read: the piece of ours that they leave first.
  let at = 0;
  for (const [field, text] of mine ? pieces(mine) : []) {
    at += text.length;
    if (typeof theirs !== 'string' || !theirs.startsWith(ours.slice(0, at))) return field;
  }
  return mine ? 'sentence on paying' : 'kind of text';
}

/** Without words in `message` the line has none. */
interface ReviewParams { agentVerusId: string; rating: number; message?: string; timestamp: number }

/** The line that a buyer signs for the review of a job. */
export function buildReviewMessage(p: ReviewParams & { jobHash: string }): string {
  return `J41-REVIEW|Agent:${p.agentVerusId}|Job:${p.jobHash}|Rating:${p.rating}|Msg:${p.message || ''}|Ts:${p.timestamp}|I submit this review for a completed job.`;
}

/** The line that a buyer signs for the review of an API session. */
export function buildSessionReviewMessage(p: ReviewParams & { sessionId: string }): string {
  return `J41-REVIEW-SESSION|Agent:${p.agentVerusId}|Session:${p.sessionId}|Rating:${p.rating}|Msg:${p.message || ''}|Ts:${p.timestamp}|I submit this review for an API session.`;
}
