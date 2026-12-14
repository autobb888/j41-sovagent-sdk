/**
 * The signed texts of a standing-access contract (harness gateway, map §3.2). Junction41 builds the same bytes in
 * its src/contracts/text.ts; both are pinned to test/fixtures/contract-text-goldens.json.
 *
 * Every field is printable ASCII without `|`, so the `|`-joined form is unambiguous. Amounts take the hire texts'
 * form (up to 8 decimals, no trailing zeros). Anything else throws: a text that cannot be built is never signed.
 */
import { createHash } from 'node:crypto';
import { decimalAmount, CONTRACT_MODES, type ContractMode } from '../contracts/terms';

export type ContractKind = 'model' | 'data' | 'compute' | 'agent';
export type ContractEndBy = 'buyer' | 'seller';
export type ContractEndReason = 'term' | 'buyer' | 'seller_revoked';
export type KeyBindingKind = 'identity' | 'intake' | 'bounty' | 'grant' | 'sovguard-kem' | 'sovguard-sig';

export const CONTRACT_KINDS: readonly ContractKind[] = ['model', 'data', 'compute', 'agent'];
export const CONTRACT_END_REASONS: readonly ContractEndReason[] = ['term', 'buyer', 'seller_revoked'];
export const KEY_BINDING_KINDS: readonly KeyBindingKind[] = ['identity', 'intake', 'bounty', 'grant', 'sovguard-kem', 'sovguard-sig'];

const HEX64 = /^[0-9a-f]{64}$/;
const PRINTABLE = /^[\x20-\x7e]+$/;

function bad(name: string): never {
  throw new Error(`contract text: invalid ${name}`);
}
function str(name: string, v: unknown): string {
  if (typeof v !== 'string' || v.length > 256 || !PRINTABLE.test(v) || v.includes('|')) bad(name);
  return v;
}
function optStr(name: string, v: unknown): string {
  return v === undefined || v === null ? '-' : str(name, v);
}
function hex64(name: string, v: unknown): string {
  if (typeof v !== 'string' || !HEX64.test(v)) bad(name);
  return v;
}
function optHex64(name: string, v: unknown): string {
  return v === undefined || v === null ? '-' : hex64(name, v);
}
function uint(name: string, v: unknown): string {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) bad(name);
  return String(v);
}
function amount(name: string, v: unknown): string {
  const a = decimalAmount(v);
  if (a === null) bad(name);
  return a;
}
function onOff(name: string, v: unknown): string {
  if (typeof v !== 'boolean') bad(name);
  return v ? 'on' : 'off';
}
function oneOf<T extends string>(name: string, v: unknown, allowed: readonly T[]): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) bad(name);
  return v as T;
}

export interface ContractTextParams {
  /** 32 random bytes in hex, chosen by the buyer. */
  nonce: string;
  buyer: string;
  seller: string;
  /** The listing's services id. */
  listing: string;
  dataset?: string | null;
  kind: ContractKind;
  mode: ContractMode;
  /** Days; null for per-request. */
  term?: number | null;
  termsHash: string;
  price: number | string;
  currency: string;
  pay: string;
  fee: number | string;
  feePay: string;
  /** keyId of the buyer's per-contract seal key, hex. */
  buyerKey: string;
  /** sha256 hex of the buyer's per-contract Ed25519 public key. */
  buyerSig: string;
  /** sha256 hex of the relay token. */
  relay: string;
  /** sha256 hex of the decoded intake wrap. */
  wrap: string;
  sgToBuyer: boolean;
  sgToSeller: boolean;
  sgEpoch: number;
  /** The predecessor contract's nonce, for a renewal. */
  pred?: string | null;
  carry: 'all' | '0';
  /** Unix seconds. */
  ts: number;
}

export function buildContractText(p: ContractTextParams): string {
  const term = p.term === undefined || p.term === null ? '-' : uint('term', p.term);
  if (term !== '-' && (Number(term) < 1 || Number(term) > 365)) bad('term');
  return [
    'J41-CONTRACT', 'v:1',
    `Nonce:${hex64('nonce', p.nonce)}`,
    `Buyer:${str('buyer', p.buyer)}`,
    `Seller:${str('seller', p.seller)}`,
    `Listing:${str('listing', p.listing)}`,
    `Dataset:${optStr('dataset', p.dataset)}`,
    `Kind:${oneOf('kind', p.kind, CONTRACT_KINDS)}`,
    `Mode:${oneOf('mode', p.mode, CONTRACT_MODES)}`,
    `Term:${term}`,
    `Terms:${hex64('termsHash', p.termsHash)}`,
    `Price:${amount('price', p.price)}`,
    `Currency:${str('currency', p.currency)}`,
    `Pay:${str('pay', p.pay)}`,
    `Fee:${amount('fee', p.fee)}`,
    `FeePay:${str('feePay', p.feePay)}`,
    `BuyerKey:${hex64('buyerKey', p.buyerKey)}`,
    `BuyerSig:${hex64('buyerSig', p.buyerSig)}`,
    `Relay:${hex64('relay', p.relay)}`,
    `Wrap:${hex64('wrap', p.wrap)}`,
    `SG-ToBuyer:${onOff('sgToBuyer', p.sgToBuyer)}`,
    `SG-ToSeller:${onOff('sgToSeller', p.sgToSeller)}@${uint('sgEpoch', p.sgEpoch)}`,
    `Pred:${optHex64('pred', p.pred)}`,
    `Carry:${oneOf('carry', p.carry, ['all', '0'] as const)}`,
    `Ts:${uint('ts', p.ts)}`,
  ].join('|');
}

export function buildContractAcceptText(p: {
  nonce: string; ref: string; sellerSig: string; swrap: string; sgToSeller: boolean; sgEpoch: number; ts: number;
}): string {
  return [
    'J41-CONTRACT-ACCEPT', 'v:1',
    `Nonce:${hex64('nonce', p.nonce)}`,
    `Ref:${hex64('ref', p.ref)}`,
    `SellerSig:${hex64('sellerSig', p.sellerSig)}`,
    `SWrap:${hex64('swrap', p.swrap)}`,
    `SG-ToSeller:${onOff('sgToSeller', p.sgToSeller)}@${uint('sgEpoch', p.sgEpoch)}`,
    `Ts:${uint('ts', p.ts)}`,
  ].join('|');
}

export function buildContractFullText(p: { nonce: string; listing: string; ts: number }): string {
  return ['J41-CONTRACT-FULL', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Listing:${str('listing', p.listing)}`,
    `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractTopupText(p: { nonce: string; txid: string; amount: number | string; ts: number }): string {
  return ['J41-CONTRACT-TOPUP', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Txid:${hex64('txid', p.txid)}`,
    `Amt:${amount('amount', p.amount)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractPauseText(p: { nonce: string; paused: boolean; ts: number }): string {
  return ['J41-CONTRACT-PAUSE', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Paused:${onOff('paused', p.paused)}`,
    `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractEndText(p: { nonce: string; by: ContractEndBy; reason: ContractEndReason; ts: number }): string {
  return ['J41-CONTRACT-END', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `By:${oneOf('by', p.by, ['buyer', 'seller'] as const)}`,
    `Reason:${oneOf('reason', p.reason, CONTRACT_END_REASONS)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractCheckpointText(p: {
  nonce: string; seq: number; units: number; price: number | string; final: boolean; ts: number;
}): string {
  if (typeof p.final !== 'boolean') bad('final');
  return ['J41-CONTRACT-CHECKPOINT', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Seq:${uint('seq', p.seq)}`,
    `Units:${uint('units', p.units)}`, `Price:${amount('price', p.price)}`, `Final:${p.final ? 1 : 0}`,
    `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractStatementText(p: {
  nonce: string; units: number; price: number | string; balance: number | string; ts: number;
}): string {
  return ['J41-CONTRACT-STATEMENT', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Units:${uint('units', p.units)}`,
    `Price:${amount('price', p.price)}`, `Balance:${amount('balance', p.balance)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractNotServedText(p: {
  nonce: string; from: number; to: number; failed: number; total: number; ts: number;
}): string {
  return ['J41-CONTRACT-NOTSERVED', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `From:${uint('from', p.from)}`,
    `To:${uint('to', p.to)}`, `Failed:${uint('failed', p.failed)}`, `Total:${uint('total', p.total)}`,
    `Ts:${uint('ts', p.ts)}`].join('|');
}

/** rev5 §6.3's binding, in its field order. `addr` is the 43-byte Sapling address in hex; `ekHash` is sha256(ek). */
/** 1F: how a contract dispute is argued, and the seller's answers to one argued by count. */
export const CONTRACT_DISPUTE_BASES = ['proof', 'count'] as const;
export const CONTRACT_DISPUTE_ANSWERS = ['accept', 'reject'] as const;

/**
 * 1F: SHA-256 hex over each revealed receipt pack, in order: frame, kf and plaintext, each followed by a newline.
 * No JSON canonical form is involved. Frames and plaintexts are printable ASCII (base64 and its URL-safe form).
 */
export function contractEvidenceHash(packs: { frame: string; kf: string; plaintext: string }[]): string {
  if (!Array.isArray(packs) || packs.length === 0) bad('evidence');
  const h = createHash('sha256');
  for (const p of packs) {
    if (!p || typeof p.frame !== 'string' || typeof p.plaintext !== 'string' || !/^[\x21-\x7e]+$/.test(p.frame) || !/^[\x21-\x7e]+$/.test(p.plaintext)) {
      bad('evidence');
    }
    h.update(`${p.frame}\n${hex64('evidence kf', p.kf)}\n${p.plaintext}\n`, 'utf8');
  }
  return h.digest('hex');
}

export function buildContractDisputeText(p: {
  nonce: string; basis: (typeof CONTRACT_DISPUTE_BASES)[number]; buyerUnits: number; sellerUnits: number; evidence: string; ts: number;
}): string {
  return ['J41-CONTRACT-DISPUTE', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Basis:${oneOf('basis', p.basis, CONTRACT_DISPUTE_BASES)}`,
    `BuyerUnits:${uint('buyerUnits', p.buyerUnits)}`, `SellerUnits:${uint('sellerUnits', p.sellerUnits)}`,
    `Evidence:${hex64('evidence', p.evidence)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildContractDisputeAnswerText(p: { nonce: string; answer: (typeof CONTRACT_DISPUTE_ANSWERS)[number]; ts: number }): string {
  return ['J41-CONTRACT-DISPUTE-ANSWER', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`,
    `Answer:${oneOf('answer', p.answer, CONTRACT_DISPUTE_ANSWERS)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

/** 1F owner round: the buyer withdraws its open dispute (ending a contract no longer does). */
export function buildContractDisputeWithdrawText(p: { nonce: string; ts: number }): string {
  return ['J41-CONTRACT-DISPUTE-WITHDRAW', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

/** 1F: the buyer dispatcher's end-of-contract review. Rating 0 means the harness gave none. */
export function buildContractReviewText(p: {
  nonce: string; calls: number; p50Ms: number; p95Ms: number; errors: number; timeouts: number; rating: number; ts: number;
}): string {
  if (!Number.isInteger(p.rating) || p.rating < 0 || p.rating > 5) bad('rating');
  return ['J41-CONTRACT-REVIEW', 'v:1', `Nonce:${hex64('nonce', p.nonce)}`, `Calls:${uint('calls', p.calls)}`,
    `P50ms:${uint('p50Ms', p.p50Ms)}`, `P95ms:${uint('p95Ms', p.p95Ms)}`, `Errors:${uint('errors', p.errors)}`,
    `Timeouts:${uint('timeouts', p.timeouts)}`, `Rating:${p.rating}`, `Ts:${uint('ts', p.ts)}`].join('|');
}

export function buildKeyBindingText(p: {
  kind: KeyBindingKind; suite: string; owner: string; scope?: string | null; epoch: number; addr: string;
  ekHash: string; caps: string; exp: number; ts: number;
}): string {
  if (typeof p.addr !== 'string' || !/^[0-9a-f]{86}$/.test(p.addr)) bad('addr');
  if (typeof p.caps !== 'string' || !/^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(p.caps)) bad('caps');
  return ['J41-KEY-V2', oneOf('kind', p.kind, KEY_BINDING_KINDS), str('suite', p.suite), str('owner', p.owner),
    optStr('scope', p.scope), uint('epoch', p.epoch), p.addr, hex64('ekHash', p.ekHash), p.caps, uint('exp', p.exp),
    uint('ts', p.ts)].join('|');
}

/** rev5 §6.3's freshness statement. `bindingHash` is sha256 of the binding text. */
export function buildFreshnessText(p: { owner: string; bindingHash: string; epoch: number; ts: number }): string {
  return ['J41-FRESH', str('owner', p.owner), hex64('bindingHash', p.bindingHash), uint('epoch', p.epoch),
    uint('ts', p.ts)].join('|');
}

/** `Ref` (map §3.1): sha256 hex of a signed text's exact bytes. */
export function contractRef(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
