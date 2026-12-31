/**
 * What the buyer of a sealed hire can do at which point of it. Junction41 refuses the rest too; here nothing is said or signed for a step that
 * can't come. It runs in a browser too.
 */
import type { OrderKind } from '../sealed-hire/format/order.js';
import { isPaid, type HireView } from './view.js';

export type BuyerStep = 'send_back' | 'complete' | 'dispute' | 'dispute_withdraw' | 'rework_accept' | 'cancel' | 'end' | 'time' | 'budget';

/** The states of the job in which each step is possible. */
export const STEP_AT: Readonly<Record<BuyerStep, readonly string[]>> = Object.freeze({
  send_back: ['delivered'],
  complete: ['delivered'],
  dispute: ['accepted', 'in_progress', 'paused', 'delivered'],
  dispute_withdraw: ['disputed'],
  rework_accept: ['disputed'],
  cancel: ['requested'],
  end: ['in_progress'],
  time: ['in_progress', 'paused'],
  budget: ['in_progress', 'paused', 'rework', 'delivered'],
});

/** The same for one kind of hire. A rented computer is `delivered` from the moment its way in is there until its time is over, so more time is asked for then. */
export const stepAt = (step: BuyerStep, kind?: OrderKind | null): readonly string[] => STEP_AT[step === 'time' && kind === 'computer' ? 'budget' : step];

/** The part of GET /v1/jobs/:id/dispute that is looked at here. */
export interface DisputeView {
  action?: string | null;
  raised_by?: string | null;
  refund_percent?: number | string | null;
  rework_cost?: number | string | null;
  dispute_cycle?: number;
  deadline_owner?: string | null;
  deadline_at?: string | null;
}

/** Until when the seller has for a rework, in seconds. Null: their time hasn't begun, because it isn't paid yet. */
export function reworkUntil(dispute: DisputeView | null | undefined): number | null {
  const at = dispute?.deadline_owner === 'seller' ? Date.parse(dispute.deadline_at ?? '') : NaN;
  return Number.isFinite(at) ? Math.floor(at / 1000) : null;
}

/**
 * Whether the buyer can do this now. A second complaint goes in two cases: the open one is the seller's own and nobody has answered it, or the
 * seller promised work again and is late with it. `dispute` is needed for these two only. `kind`: what is hired; left out, a sovagent's work.
 */
export function canStep(step: BuyerStep, job: Pick<HireView, 'status' | 'payment'>, { dispute, seller, now, kind }: { dispute?: DisputeView | null; seller: string; now: number; kind?: OrderKind | null }): boolean {
  const at = String(job.status);
  if (step === 'dispute' && !isPaid(job)) return false;
  if (stepAt(step, kind).includes(at)) return true;
  if (step !== 'dispute' || !dispute) return false;
  const until = reworkUntil(dispute);
  return at === 'disputed' ? dispute.raised_by === seller && ['pending', 'rework'].includes(dispute.action ?? 'pending') : at === 'rework' && until !== null && until <= now;
}
