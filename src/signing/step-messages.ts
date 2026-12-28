/** The signed texts of the steps in a hire that both kinds of hire have. They need nothing, so a browser has them too. */

export interface DisputeRespondMessageParams {
  /** Job hash (or request_signature) from the platform */
  jobHash: string;
  /** Dispute response action */
  action: 'refund' | 'rework' | 'rejected';
  /** Unix timestamp (seconds) */
  timestamp: number;
  /** Is it a sealed hire (`job.sealed` is there)? Its text has the whole number of the hire. */
  isSealed?: boolean;
}

export interface ReworkAcceptMessageParams {
  /** Job hash (or request_signature) from the platform */
  jobHash: string;
  /** Unix timestamp (seconds) */
  timestamp: number;
  /** Is it a sealed hire (`job.sealed` is there)? Its text has the whole number of the hire. */
  isSealed?: boolean;
}

/** The first 16 characters in a readable hire, all of them in a sealed one: Junction41 refuses a short number there. */
const numberIn = ({ jobHash, isSealed }: { jobHash: string; isSealed?: boolean }): string => (isSealed ? jobHash : jobHash.slice(0, 16));

/**
 * Build the canonical dispute-respond message for signing.
 * Uses first 16 chars of jobHash per platform spec, and all of it with `isSealed`.
 */
export function buildDisputeRespondMessage(params: DisputeRespondMessageParams): string {
  return `J41-DISPUTE-RESPOND|Job:${numberIn(params)}|Action:${params.action}|Ts:${params.timestamp}`;
}

/**
 * Build the canonical rework-accept message for signing.
 * Uses first 16 chars of jobHash per platform spec, and all of it with `isSealed`.
 */
export function buildReworkAcceptMessage(params: ReworkAcceptMessageParams): string {
  return `J41-REWORK-ACCEPT|Job:${numberIn(params)}|Ts:${params.timestamp}`;
}

/**
 * Build the canonical dispute-withdraw message for signing (buyer side).
 * Uses the FULL jobHash: the platform verifies `J41-DISPUTE-WITHDRAW|Job:<job_hash>|Ts:<ts>`
 * and accepts no truncated variant (withdraw is a newer action than respond/rework-accept).
 */
export function buildDisputeWithdrawMessage(jobHash: string, timestamp: number): string {
  return `J41-DISPUTE-WITHDRAW|Job:${jobHash}|Ts:${timestamp}`;
}

/**
 * Build the canonical complete message for signing.
 * Used by buyers to confirm work has been delivered satisfactorily.
 */
export function buildCompleteMessage(jobHash: string, timestamp: number): string {
  return `J41-COMPLETE|Job:${jobHash}|Ts:${timestamp}|I confirm the work has been delivered satisfactorily.`;
}
