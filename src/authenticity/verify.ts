/**
 * Local verification of an authenticity snapshot (J41 backend src/authenticity/sign.ts).
 *
 * WHY LOCAL, not POST /v1/authenticity/verify: asking the platform whether its own signature is valid
 * proves nothing to a client that does not trust the platform or the wire (a MITM would answer
 * `valid: true`). Here the SDK rebuilds the signed bytes itself from the snapshot's fields and checks the
 * VerusID `signdata` signature offline against the platform identity's on-chain keys. The verify
 * endpoint stays available to anyone who wants the platform's answer; this SDK does not use it.
 *
 * THE SIGNED BYTES (backend snapshotSigningPayload, controller ruling S3), and nothing else:
 *   { identity, role, formula_version, score, tier, partial,
 *     evidence_public_sha256: sha256(JCS(evidence)), as_of }
 *   datahash = sha256(JCS(that object))
 * Every value is checked exactly as the backend checks it before signing, so anything the backend could
 * not have signed fails here before any crypto. A test pins the result to the backend's golden.
 *
 * THE SIGNER IS PINNED: the keys come from `getIdentityKeys(platformIdentity)` (default `agentplatform@`),
 * never from the snapshot. witness.signedBy must be that identity's i-address or its name (the backend
 * writes the name when it could not resolve itself at signing time); the signature is checked as made
 * by the resolved i-address. A self-consistent snapshot signed by any other identity fails. Trust root:
 * `getIdentityKeys`, which on mainnet requires the J41_PLATFORM_SIGNER pin (J41Client.getIdentityKeys).
 *
 * FAIL CLOSED: anything malformed, any mismatch, a wrong version, an unreachable key lookup is
 * `verified: false` (the lookup failure is also marked `unavailable`). This function never throws and
 * never answers `verified: true` without a signature that checked out.
 */
import * as crypto from 'crypto';
import { canonicalize } from 'json-canonicalize';
import { verifySigndataOffline, type IdentityKeysResolver, type NetworkName } from '../identity/witness-verify.js';
import type { AuthenticitySigningPayload, AuthenticityVerifyResult } from './types.js';

// @ts-ignore - VerusCoin fork, no bundled types
const { fromBase58Check } = require('@bitgo/utxo-lib/dist/src/address');

/** The platform identity whose signature a snapshot must carry (the backend's PLATFORM_SIGNING_ID default). */
export const AUTHENTICITY_PLATFORM_IDENTITY = 'agentplatform@';

const ROLES = ['seller', 'buyer'];
const TIERS = ['new', 'reputable', 'mixed', 'caution', 'flagged'];
const ITEM_KEYS = ['audience', 'key', 'label', 'value'];
const DECIMAL = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const B58 = '1-9A-HJ-NP-Za-km-z';
/** = backend isAddressShaped: an i-/R-address, a Sapling z-address or a friendly name ('@'). Public evidence never holds one. */
const ADDRESS_SHAPED = [
  new RegExp(`(^|[^${B58}])[iR][${B58}]{33}(?![${B58}])`),
  /(^|[^0-9a-z])zs1[02-9ac-hj-np-z]{20,}/,
  /@/,
];

const sha256Hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function fail(field: string): never {
  throw new TypeError(`authenticity snapshot: invalid ${field}`);
}

function canonicalScore(v: unknown): number | null {
  if (v === null) return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && DECIMAL.test(v) ? Number(v) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) fail('score');
  return n;
}

function canonicalAsOf(v: unknown): string {
  const ms = v instanceof Date ? v.getTime() : typeof v === 'string' ? Date.parse(v) : Number.NaN;
  if (!Number.isFinite(ms)) fail('as_of');
  return new Date(ms).toISOString();
}

function checkPublicEvidence(v: unknown): unknown[] {
  if (!Array.isArray(v)) fail('evidence');
  for (const e of v) {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) fail('evidence item');
    const keys = Object.keys(e).sort();
    if (keys.length !== ITEM_KEYS.length || keys.some((k, i) => k !== ITEM_KEYS[i])) fail('evidence item keys');
    const { key, label, value, audience } = e as Record<string, unknown>;
    if (typeof key !== 'string' || key === '' || typeof label !== 'string' || audience !== 'public') fail('evidence item');
    const scalar = value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
    if (!scalar) fail(`evidence value of ${key}`);
    if (typeof value === 'string' && ADDRESS_SHAPED.some((re) => re.test(value))) fail(`evidence value of ${key} (address-shaped)`);
  }
  return v;
}

/**
 * The canonical object the platform signed, rebuilt from a snapshot's fields (the shape
 * GET /v1/identity/:id/authenticity serves: `formulaVersion`, `evidence`, `asOf`, ...).
 * Throws a TypeError on anything the backend would have refused to sign.
 */
export function authenticitySigningPayload(snapshot: unknown): AuthenticitySigningPayload {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) fail('snapshot');
  const s = snapshot as Record<string, unknown>;
  if (typeof s.identity !== 'string' || s.identity === '') fail('identity');
  if (typeof s.role !== 'string' || !ROLES.includes(s.role)) fail('role');
  if (typeof s.formulaVersion !== 'string' || s.formulaVersion === '') fail('formula_version');
  if (typeof s.tier !== 'string' || !TIERS.includes(s.tier)) fail('tier');
  if (typeof s.partial !== 'boolean') fail('partial');
  const score = canonicalScore(s.score);
  if (s.tier === 'new' && score !== null) fail('score for tier new');
  if (score === null && s.tier !== 'new' && s.tier !== 'flagged') fail('score for a scored tier');
  const evidence = checkPublicEvidence(s.evidence);
  return {
    identity: s.identity,
    role: s.role,
    formula_version: s.formulaVersion,
    score,
    tier: s.tier,
    partial: s.partial,
    evidence_public_sha256: sha256Hex(canonicalize(evidence)),
    as_of: canonicalAsOf(s.asOf),
  };
}

/** sha256 hex of the canonical signed object: the `datahash` the platform's `signdata` saw. */
export function authenticityDatahash(snapshot: unknown): string {
  return sha256Hex(canonicalize(authenticitySigningPayload(snapshot)));
}

export interface VerifyAuthenticityOptions {
  /** Chain whose id is bound into the signature. Default 'verustest'. A wrong network never verifies. */
  network?: NetworkName;
  /** The identity whose signature counts. Default `agentplatform@`. */
  platformIdentity?: string;
}

function isIAddress(v: unknown): v is string {
  if (typeof v !== 'string' || !/^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) return false;
  try {
    return fromBase58Check(v).hash.length === 20;
  } catch {
    return false;
  }
}

function readWitness(w: unknown): { signedBy: string; signature: string; signatureHeight: unknown } | null {
  if (w === null || typeof w !== 'object' || Array.isArray(w)) return null;
  const r = w as Record<string, unknown>;
  if (r.schemaVersion !== 1 || r.algorithm !== 'verusid-signdata-sha256') return null;
  if (typeof r.signedBy !== 'string' || r.signedBy === '' || typeof r.signature !== 'string' || r.signature === '') return null;
  return { signedBy: r.signedBy, signature: r.signature, signatureHeight: r.signatureHeight };
}

/**
 * Verify an authenticity snapshot's platform signature locally (see the file header).
 * `verified: true` only when the signature over the recomputed datahash checks out against the pinned
 * platform identity's on-chain keys. Never throws.
 */
export async function verifyAuthenticitySnapshot(
  snapshot: unknown,
  resolver: IdentityKeysResolver,
  opts: VerifyAuthenticityOptions = {},
): Promise<AuthenticityVerifyResult> {
  try {
    const network: NetworkName = opts.network ?? 'verustest';
    const pinned = opts.platformIdentity ?? AUTHENTICITY_PLATFORM_IDENTITY;
    if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return { verified: false, reason: 'malformed' };
    const s = snapshot as Record<string, unknown>;

    const witness = readWitness(s.witness);
    if (!witness) return { verified: false, reason: 'malformed_witness' };

    let payload: AuthenticitySigningPayload;
    try {
      payload = authenticitySigningPayload(s);
    } catch (e) {
      return { verified: false, reason: `malformed: ${(e as Error).message}` };
    }
    const datahash = sha256Hex(canonicalize(payload));

    if (s.signature !== undefined && s.signature !== witness.signature) return { verified: false, reason: 'signature_mismatch', datahash };
    if (s.signedPayload !== undefined && canonicalize(s.signedPayload) !== canonicalize(payload)) {
      return { verified: false, reason: 'signed_payload_mismatch', datahash };
    }
    if (s.datahash !== undefined && s.datahash !== datahash) return { verified: false, reason: 'datahash_mismatch', datahash };

    // The pin: the PLATFORM identity's keys, looked up by the pinned name, never by witness.signedBy.
    let keys: Awaited<ReturnType<IdentityKeysResolver['getIdentityKeys']>>;
    try {
      keys = await resolver.getIdentityKeys(pinned);
    } catch (e) {
      return { verified: false, unavailable: true, reason: `signer_keys_unavailable: ${(e as Error)?.message ?? String(e)}`, datahash };
    }
    if (!keys || !isIAddress(keys.iaddress)) return { verified: false, reason: 'signer_keys_malformed', datahash };
    if (witness.signedBy !== keys.iaddress && witness.signedBy !== pinned) return { verified: false, reason: 'signer_mismatch', datahash };

    const res = verifySigndataOffline({
      datahashHex: datahash,
      signature: witness.signature,
      signerIAddress: keys.iaddress,
      primaryAddresses: Array.isArray(keys.primaryAddresses) ? keys.primaryAddresses : [],
      minimumSignatures: typeof keys.minimumSignatures === 'number' ? keys.minimumSignatures : 1,
      signatureHeight: typeof witness.signatureHeight === 'number' ? witness.signatureHeight : null,
      network,
    });
    if (res.verified !== true) return { verified: false, reason: res.reason ?? 'invalid', datahash };
    return { verified: true, datahash, signer: keys.iaddress };
  } catch (e) {
    return { verified: false, reason: `error: ${(e as Error)?.message ?? String(e)}` };
  }
}
