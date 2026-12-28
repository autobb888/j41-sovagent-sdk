/**
 * What a buyer can still do in a sealed hire that nobody can open for them any more: say so, accept the work, dispute it without words, take the dispute
 * back. The texts name the hire by its number, which stands in the order that they signed.
 */
import { canStep, type DisputeView } from '../hires/places.js';
import { buildDispute, buildKeysLost, jobRef, parseHireLine, type HireLine } from '../sealed-hire/format/lines.js';
import { buildCompleteMessage, buildDisputeWithdrawMessage } from '../signing/step-messages.js';
import { BuyerHireError } from './errors.js';
import type { PhoneStep, SealedJob } from './hire.js';

export type LostStep = 'keys_lost' | 'complete' | 'dispute' | 'dispute_withdraw';

/**
 * The text for the phone. `person` is who is signed in. `keys_lost` counts for good: the page asks first, and only when no wallet and no browser
 * opens the hire.
 */
export function stepWithoutKey(action: LostStep, { job, person, now, dispute }: { job: SealedJob; person: string; now: number; dispute?: DisputeView | null }): PhoneStep {
  const text = job?.hire?.text ?? '';
  let line: HireLine;
  let ref: string;
  try { [line, ref] = [parseHireLine(text), jobRef(text)]; } catch { throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the order'); }
  if (ref !== job.jobHash) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the hire\'s number');
  if (line.from !== person) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'From');
  if (action !== 'keys_lost' && !canStep(action, job, { dispute, seller: line.to, now })) throw new BuyerHireError('HIRE_NOT_NOW');
  const made: Record<LostStep, () => string> = {
    keys_lost: () => buildKeysLost({ ref, ts: now }),
    complete: () => buildCompleteMessage(ref, now),
    dispute: () => buildDispute({ ref, reason: null, ts: now }),
    dispute_withdraw: () => buildDisputeWithdrawMessage(ref, now),
  };
  return { action, text: made[action](), more: {} };
}
