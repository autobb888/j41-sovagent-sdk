/**
 * Per-type VDXF allowlists for inbox accepts — the single source of truth.
 *
 * Why this module exists: `acceptReview`, `acceptAttestationTuple` and
 * `acceptJobRecord` each carried their own inline copy of an allowlist. Audit
 * 2026-06-02 H8 added them; commit 52f8d07 later had to NARROW the review one
 * after a review found it admitting the attestation key — a compromised platform
 * inbox could otherwise hand back any VDXF key (e.g. `agent.payAddress`) and we
 * would write attacker-controlled data to our own on-chain identity.
 *
 * Three inline copies is three chances to drift. Batched accepts
 * (`acceptInboxBatch`) add a fourth caller, so the allowlists live here and every
 * path — single and batched — goes through `buildInboxVdxfAdditions`. An item's
 * additions are gated against ITS OWN type before any merging happens, so a key
 * can never ride into a batch under a different item's type.
 *
 * Pure: no network, no wallet, no chain. Error messages are byte-compatible with
 * the previous inline implementations because existing tests pin them
 * (`test/accept-review-path.test.ts`, `test/accept-attestation.test.ts`) — those
 * tests are the regression proof that 52f8d07 is preserved.
 */

import { makeSubDD, contentmultimapValueByteSize, renameKeys, DATA_DESCRIPTOR_KEY } from '../onboarding/vdxf.js';
import { keyAddress, type KeyForm, type KeyNetwork } from '../keys/index.js';

export type InboxAcceptType = 'review' | 'attestation' | 'job_record';

/**
 * Conservative ceiling on the TOTAL additions merged into one batch tx.
 *
 * The per-value cliff (~5.5KB script element) is enforced separately by
 * `assertContentmultimapValueSizes`; this is a belt-and-braces total. The
 * one-item-per-key rule structurally caps a batch at 3 distinct keys today
 * (review.record, review.attestation, job.record), so 3 x ~5000 = 15000 is an
 * upper bound that should never bind in practice. It exists so that if the key
 * set grows later, a batch degrades by DEFERRING items to the next cycle rather
 * than silently building an oversized transaction.
 */
export const MAX_BATCH_ADDITION_BYTES = 15000;

/** The one key of each type. A review's is NOT the attestation's — see 52f8d07. */
const KEY_OF_TYPE: ReadonlyMap<InboxAcceptType, string> = new Map([
  ['review', 'record.review'],
  ['attestation', 'record.reviewAttestation'],
  ['job_record', 'record.job'],
]);

function keyOfType(type: InboxAcceptType): string {
  const name = KEY_OF_TYPE.get(type);
  if (!name) throw new Error(`unsupported inbox type: ${String(type)}`);
  return name;
}

/**
 * The exact allowlist for one inbox item type: its key, on testnet under the old name and the new one. Without a network it
 * is the old one alone, as it was before there were others. Throws on an unknown type — never defaults open.
 */
export function inboxAllowlistForType(type: InboxAcceptType, network?: KeyNetwork): ReadonlySet<string> {
  const name = keyOfType(type);
  const old = keyAddress(name, network ?? 'verustest', 'before');
  return new Set(network ? [old, keyAddress(name, network)] : [old]);
}

/** Human-readable namespace label used in the pinned error strings. */
const NAMESPACE_LABEL: Record<InboxAcceptType, string> = {
  review: 'review.*',
  attestation: 'review.attestation',
  job_record: 'job.*',
};

/** What a dropped-key warning says the expected namespace was. */
const DROP_LABEL: Record<InboxAcceptType, string> = {
  review: 'not in review.* namespace',
  attestation: 'not review.attestation',
  job_record: 'not in job.* namespace',
};

/**
 * The subset of an inbox item this module reads. Deliberately NOT an index
 * signature: `InboxItemDetail` has no index signature, so requiring one here
 * would make the real type non-assignable. `amount` / `currency` / `completedAt`
 * are not on `InboxItem` at all (the previous inline code reached them via
 * `as any`) — they are typed `unknown` so callers can pass them when present.
 */
export interface InboxItemLike {
  vdxfData?: Record<string, unknown> | null;
  senderVerusId?: string;
  jobHash?: string;
  amount?: unknown;
  currency?: unknown;
  completedAt?: unknown;
}

/**
 * Validate one inbox item's vdxfData against ITS OWN type gate and return the
 * vdxfAdditions map for that item alone.
 *
 * Throws when the item is unusable: unknown type, nothing left after the
 * whitelist, or absent vdxfData for a type that must not synthesize. `review`
 * and `attestation` must never be synthesized — the buyer's signature covers the
 * exact bytes the platform emitted, so rebuilding locally would stamp a fresh
 * timestamp and produce an unverifiable record. `job_record` keeps its historical
 * synthesis fallback.
 *
 * `label` prefixes messages, e.g. "acceptReview <inboxId>".
 *
 * `names` is the network and the form of the identity that receives the item: the result has the names of that identity,
 * whichever the item came with. Without a form it has those of the item. An item with its key under two names is refused:
 * only one of the two values could have been looked at before it came here.
 */
export function buildInboxVdxfAdditions(
  type: InboxAcceptType,
  inboxItem: InboxItemLike,
  label: string,
  names: { network: KeyNetwork; form?: KeyForm } = { network: 'verustest' },
): Record<string, unknown[]> {
  const { network, form } = names;
  const allow = inboxAllowlistForType(type, network);
  // Null-prototype: the membership test below must not consult Object.prototype.
  const vdxfAdditions: Record<string, unknown[]> = Object.create(null);

  const hasData = !!inboxItem.vdxfData && Object.keys(inboxItem.vdxfData).length > 0;

  if (hasData) {
    for (const [key, value] of Object.entries(inboxItem.vdxfData!)) {
      if (value == null) continue;
      if (!allow.has(key)) {
        console.error(
          `[J41] ${label}: dropping unexpected VDXF key ${key} ` +
          `(${DROP_LABEL[type]}) — possible platform tampering`,
        );
        continue;
      }
      vdxfAdditions[key] = Array.isArray(value) ? value : [value];
    }
    if (Object.keys(vdxfAdditions).length === 0) {
      throw new Error(`${label}: inbox vdxfData contained no ${NAMESPACE_LABEL[type]} keys after whitelist`);
    }
    if (Object.keys(vdxfAdditions).length > 1) {
      throw new Error(`${label}: inbox vdxfData has its key under two names (${Object.keys(vdxfAdditions).join(', ')}) — possible platform tampering`);
    }
    return form ? renameKeys(vdxfAdditions, { network, form }) : vdxfAdditions;
  }

  // No pre-formatted VDXF payload.
  if (type === 'job_record') {
    const jobRecord: Record<string, unknown> = { timestamp: Math.floor(Date.now() / 1000) };
    if (inboxItem.senderVerusId) jobRecord.buyer = inboxItem.senderVerusId;
    if (inboxItem.jobHash) jobRecord.jobHash = inboxItem.jobHash;
    if (inboxItem.amount != null) jobRecord.amount = inboxItem.amount;
    if (inboxItem.currency) jobRecord.currency = inboxItem.currency;
    if (inboxItem.completedAt) jobRecord.completedAt = inboxItem.completedAt;
    const key = keyAddress(keyOfType(type), network, form ?? 'before');
    vdxfAdditions[key] = [makeSubDD(key, JSON.stringify(jobRecord))];
    return vdxfAdditions;
  }

  const missingKey = type === 'review' ? 'review.record' : 'review.attestation';
  throw new Error(
    `${label}: inbox item has no VDXF ${missingKey} — ` +
    `refusing to synthesize one (would produce an unverifiable on-chain record)`,
  );
}

/** Total byte size of every value across an additions map. */
export function additionsByteSize(additions: Record<string, unknown[]>): number {
  let total = 0;
  for (const values of Object.values(additions)) {
    for (const v of values) total += contentmultimapValueByteSize(v);
  }
  return total;
}

/** One item to include in a batched accept. */
export interface InboxBatchItemRef {
  id: string;
  type: InboxAcceptType;
}

/**
 * Outcome of one batched accept. Every item lands in exactly one bucket, so the
 * caller can apply the right retry semantics per item rather than treating the
 * whole batch as a single success/failure.
 */
export interface InboxBatchResult {
  /** Broadcast txid, or null when nothing needed a chain write. */
  txid: string | null;
  /**
   * The expiryHeight stamped into the broadcast tx, or null when nothing was
   * broadcast. The caller needs this to decide when a pending write is provably
   * dead rather than merely slow: a wall-clock guess would release the gate while
   * the tx is still valid in the mempool and rebuild the double-spend.
   */
  expiryHeight: number | null;
  /** Items whose value is on-chain (freshly written, or already present). */
  written: InboxBatchItemRef[];
  /** Inbox ids the backend has acknowledged as accepted. */
  acked: string[];
  /** On-chain but the ack failed — transient; must NOT count against a retry budget. */
  ackFailed: Array<{ id: string; error: string }>;
  /** Hard, item-specific failures. The caller dead-letters these individually. */
  rejected: Array<{ id: string; type: string; error: string }>;
  /** Transient, item-specific — retried next cycle, neither counted nor cleared. */
  deferred: Array<{ id: string; type: string; reason: string }>;
  /** Items the backend already reported as non-pending when fetched. */
  alreadyDone: string[];
  /** Receipts (job records) that are on chain already, now or earlier. They are in `written` too, and nothing was paid for them. */
  foundOnChain: string[];
  /** Receipts that were written although nobody could look whether they are on chain already, and why. */
  uncheckedReceipts: Array<{ id: string; reason: string }>;
}

/**
 * True when a review for `jobHash` is already recorded on-chain under `key`.
 *
 * Defence in depth against non-idempotent re-emits: the platform's
 * `POST /v1/reviews` can mint a fresh inbox item for a review that was already
 * written, which would then be written to the identity a second time — a redundant
 * update and a redundant 10,000-sat fee.
 *
 * `valueAlreadyOnChain` only catches a byte-identical re-emit; this catches one that
 * differs in any field while carrying the same `jobHash`, which is the property that
 * actually identifies a review. Compares by decoded jobHash, so it works for both
 * hex(JSON) and DataDescriptor-wrapped records.
 */
export function jobHashAlreadyOnChain(
  onChain: Record<string, unknown>,
  key: string,
  jobHash: string | null | undefined,
): boolean {
  if (!jobHash || !onChain) return false;
  const existing = onChain[key];
  if (existing === undefined || existing === null) return false;
  for (const v of (Array.isArray(existing) ? existing : [existing])) {
    if (extractJobHash(v) === jobHash) return true;
  }
  return false;
}

/** Best-effort jobHash extraction from an on-chain or inbox record value. */
export function extractJobHash(value: unknown): string | null {
  try {
    let v: unknown = value;
    // Unwrap a makeSubDD DataDescriptor if present.
    if (v && typeof v === 'object') {
      const dd = (v as Record<string, unknown>)[DATA_DESCRIPTOR_KEY] as Record<string, unknown> | undefined;
      if (dd) {
        const od = dd.objectdata;
        v = od && typeof od === 'object' && typeof (od as Record<string, unknown>).message === 'string'
          ? (od as Record<string, unknown>).message
          : od;
      }
    }
    if (typeof v === 'string') {
      let json = v;
      if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0) json = Buffer.from(v, 'hex').toString('utf8');
      const parsed = JSON.parse(json);
      const jh = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).jobHash : null;
      return typeof jh === 'string' ? jh : null;
    }
    if (v && typeof v === 'object') {
      const jh = (v as Record<string, unknown>).jobHash;
      return typeof jh === 'string' ? jh : null;
    }
  } catch { /* not decodable */ }
  return null;
}

/** Safe message extraction — a non-Error throw must not break a catch block. */
export function errMsg(e: unknown): string {
  return (e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e)) || String(e);
}

/**
 * True when the backend reports this inbox item was already accepted.
 *
 * The ack handler flips status→accepted and then best-effort inserts a cached
 * review row; those two steps are NOT in one transaction. Once the status UPDATE
 * commits the item is accepted no matter what follows, and re-accepting returns
 * 400 ALREADY_PROCESSED. That is terminal success — it is what a lost ack
 * response looks like on retry. Matched on the machine code, never the prose.
 */
export function isAlreadyProcessed(e: unknown): boolean {
  return !!(e && typeof e === 'object' && (e as { code?: string }).code === 'ALREADY_PROCESSED');
}

/**
 * True when `key`'s value is already present on-chain with the same content.
 *
 * Used to skip a redundant broadcast when only the backend ack is outstanding.
 * Without it, a persistently failing ack rebroadcasts identical data every cycle
 * at 10,000 sats a time. Compared structurally — on-chain values round-trip
 * through JSON, so reference equality is not available.
 */
export function valueAlreadyOnChain(
  onChain: Record<string, unknown>,
  key: string,
  values: unknown[],
): boolean {
  const existing = onChain?.[key];
  if (existing === undefined || existing === null) return false;
  const existingArr = Array.isArray(existing) ? existing : [existing];
  if (existingArr.length !== values.length) return false;
  try {
    return JSON.stringify(existingArr) === JSON.stringify(values);
  } catch {
    return false;
  }
}
