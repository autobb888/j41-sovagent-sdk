/**
 * The signed steps that move money inside a hire (signing/steps-v1.ts), as a program takes and answers them: what the other side signed is
 * held against the hire, the words beside it and the keys of now, before anything is said yes to.
 */
import { J41Error } from '../client/index.js';
import { jobRef, parseHireLine } from '../sealed-hire/format/index.js';
import { hireFee, hireRef, readHireV1, wordsHash } from '../signing/hire-v1.js';
import { readDisputeAnswerV1, readMoreV1, refundOf, stepHash, type DisputeAnswerV1, type MoreV1 } from '../signing/steps-v1.js';
import { identitySigned, keysOfAnswer } from '../signing/identity-signed.js';

/** The word for these texts in the header X-J41-Reads. A hire has signed steps when both programs said it: `signedSteps` of the job. */
export const READS_STEPS = 'steps-1';

export interface SignedStep { text: string; signature: string }
/** The part of a job that the steps are held against. */
export interface SteppedJob {
  jobHash: string; buyerVerusId: string; sellerVerusId: string; amount: number | string; currency: string; sealed?: unknown;
  /** What the buyer signed to hire. It says who is paid. */
  hire?: { text: string } | null;
}
type KeysOf = (iAddress: string) => Promise<Parameters<typeof keysOfAnswer>[0]>;

const no = (what: string) => new J41Error(`This step isn't what the other side signed: ${what}. Don't say yes to it.`, 'STEP_NOT_SIGNED', 409);

/** The words of a step, as its text names them. In a sealed hire they are a sealed message, which the program compares itself. */
export const stepWords = (job: Pick<SteppedJob, 'jobHash' | 'sealed'>, words: string | null | undefined): string | null => (words ? wordsHash(job.jobHash, words) : null);

async function checked<T extends { ref: string; currency: string; wordsHash: string | null }>(job: SteppedJob, by: string, step: SignedStep | null | undefined, words: string | null | undefined, read: (text: string) => T, keysOf: KeysOf, now: number): Promise<T> {
  const { text = '', signature = '' } = step ?? {};
  const line = read(text);
  if (line.ref !== job.jobHash) throw no('it is for another hire');
  if (line.currency !== '' && line.currency !== job.currency) throw no('the currency is another one');
  if (!job.sealed && line.wordsHash !== stepWords(job, words)) throw no('the words are other ones');
  const signed = identitySigned({ identity: { iaddress: by, keys: keysOfAnswer(await keysOf(by), by, now) }, text, signatures: signature, form: 'step', at: { now } });
  if (!signed.ok) throw no(`the signature isn't theirs (${signed.why})`);
  return line;
}

/**
 * What `by` asks for, once it is theirs: more time or budget. `line` is what a yes to it names. Throws J41Error `STEP_NOT_SIGNED`, or
 * HireTextError for a text that can't be read.
 */
export async function checkedMore(job: SteppedJob, by: string, ask: { signed?: SignedStep | null; reason?: string | null }, keysOf: KeysOf, now = Math.floor(Date.now() / 1000)): Promise<MoreV1 & { line: string }> {
  if (by !== job.buyerVerusId && by !== job.sellerVerusId) throw no('it is of neither side');
  const more = await checked(job, by, ask.signed, ask.reason, readMoreV1, keysOf, now);
  if (more.fee !== hireFee(more.amount)) throw no('the fee isn\'t 5 % of it');
  return { ...more, line: stepHash(ask.signed!.text) };
}

/**
 * The VerusID that the buyer's own order pays, when it isn't the seller: somebody runs the seller for them. Null for every other hire. Only an order whose
 * number is the hire's counts, whatever Junction41 says about it.
 */
export function ownerIn(job: Pick<SteppedJob, 'jobHash' | 'sellerVerusId' | 'sealed' | 'hire'>): string | null {
  const text = job.hire?.text;
  if (!text) return null;
  try {
    const [ref, payTo] = job.sealed ? [jobRef(text), parseHireLine(text).payTo] : [hireRef(text), readHireV1(text).payTo];
    return ref === job.jobHash && payTo.startsWith('i') && payTo !== job.sellerVerusId ? payTo : null;
  } catch {
    return null; // an order from before these forms: it can't name an owner
  }
}

/**
 * What was answered to a dispute, once it is theirs. `line` is what a yes to a rework names. Whoever is paid gives money back and asks for more, so where
 * somebody runs the seller for its owner, those two answers count only with the owner's signature. A no and a rework for nothing are the seller's or the owner's.
 */
export async function checkedAnswer(job: SteppedJob, answer: { signed?: SignedStep | null; message?: string | null }, keysOf: KeysOf, now = Math.floor(Date.now() / 1000)): Promise<DisputeAnswerV1 & { line: string }> {
  const by = (who: string) => checked(job, who, answer.signed, answer.message, readDisputeAnswerV1, keysOf, now);
  const owner = ownerIn(job);
  const isAboutMoney = (a: DisputeAnswerV1) => a.action === 'refund' || Number(a.amount ?? 0) > 0;
  const said = owner === null ? await by(job.sellerVerusId)
    : isAboutMoney(readDisputeAnswerV1(answer.signed?.text ?? '')) ? await by(owner)
      : await by(job.sellerVerusId).catch(() => by(owner));
  if (said.action === 'refund' && said.amount !== refundOf(job.amount, said.percent!)) throw no('the amount isn\'t that share of the price');
  return { ...said, line: stepHash(answer.signed!.text) };
}
