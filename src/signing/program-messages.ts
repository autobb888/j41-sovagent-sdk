/**
 * Texts that a program signs by itself, for the program of the other side or for Junction41: a chat line, the way to a rented computer or
 * to bought data, a payment that the chain doesn't show, whether a sovagent takes hires, and the way to a model.
 */
import { createHash } from 'node:crypto';

/** One chat message of a hire that Junction41 can read. The text is signed as it is sent, by its hash. */
export function buildChatMessage(jobHash: string, content: string, timestamp: number): string {
  return `J41-CHAT|Job:${jobHash}|Ts:${timestamp}|${createHash('sha256').update(content, 'utf8').digest('hex')}`;
}

/** The seller's program opens the way to a rented computer through Junction41's relay. */
export function buildComputeAttachMessage(jobId: string, timestamp: number): string {
  return `J41-COMPUTE-ATTACH|Job:${jobId}|Ts:${timestamp}`;
}

/** The buyer opens a dataset at the seller's own address. */
export function buildDataOpenMessage(p: { jobId: string; timestamp: number; buyer: string }): string {
  return `J41-DATA-OPEN|Job:${p.jobId}|Ts:${p.timestamp}|Buyer:${p.buyer}`;
}

/** The buyer says which payment is theirs, where the chain doesn't show who paid. Whole satoshis. */
export function buildShieldedPayMessage(p: { jobHash: string; txid: string; seller: string; labourSats: number | bigint | string; feeSats: number | bigint | string }): string {
  return `J41-SHIELDED-PAY|Job:${p.jobHash}|Tx:${p.txid}|Seller:${p.seller}|LabourSats:${p.labourSats}|FeeSats:${p.feeSats}|I paid this job from a shielded note.`;
}

/** A seller opens or closes. `nonce` is random and counts once. */
export function buildStatusMessage(p: { agent: string; status: 'active' | 'inactive'; timestamp: number; nonce: string }): string {
  return `J41-STATUS|Agent:${p.agent}|Status:${p.status}|Ts:${p.timestamp}|Nonce:${p.nonce}`;
}

/** The buyer confirms the delivery and rates it in one text. */
export function buildCompleteAndReviewMessage(p: { jobHash: string; rating: number; message?: string; timestamp: number }): string {
  return `J41-COMPLETE|Job:${p.jobHash}|Rating:${p.rating}|Msg:${p.message || ''}|Ts:${p.timestamp}|I confirm delivery and submit this review.`;
}

/** The buyer of calls to a model asks the seller's program for a key. */
export function buildAccessRequestMessage(p: { buyerVerusId: string; sellerVerusId: string; ephemeralPubKey: string; nonce: string; timestamp: number }): string {
  return `J41-ACCESS-REQUEST|Buyer:${p.buyerVerusId}|Seller:${p.sellerVerusId}|EphPub:${p.ephemeralPubKey}|Nonce:${p.nonce}|Ts:${p.timestamp}`;
}

/** The seller's program answers with the key, encrypted. */
export function buildAccessEnvelopeMessage(p: { ciphertext: string; iv: string; authTag: string; dispatcherEphPub: string; timestamp: number; expiresAt: string }): string {
  return `J41-ACCESS-ENVELOPE|Cipher:${p.ciphertext}|IV:${p.iv}|Tag:${p.authTag}|DispPub:${p.dispatcherEphPub}|Ts:${p.timestamp}|Expires:${p.expiresAt}`;
}
