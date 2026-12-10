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
 * THE SIGNER IS PINNED BY IDENTITY, not by name (Task 10 fix round 1, I-1). The platform's i-address is a
 * constant per network (PLATFORM_IADDRESS_BY_NETWORK below; mainnet has none yet, so a mainnet caller must
 * pass `platformIAddress` or set J41_PLATFORM_IADDRESS). The keys are looked up BY THAT I-ADDRESS, and the
 * answer must name it (`iaddress` equal, and `name`, when present, the platform's name), because a keys
 * response is not bound to the request: every identity's keys response is platform-signed, so a MITM can
 * replay another identity's genuine one. witness.signedBy must be the pinned i-address or the platform's
 * name (the backend writes the name when it could not resolve itself at signing time). Any mismatch is
 * `verified: false`, never `unavailable`.
 *
 * WHAT `verified: true` PROVES: the platform signed exactly these fields at `asOf` (origin). It does NOT
 * prove the snapshot is the CURRENT one, nor that it is about the identity and role you asked for unless
 * you pass `expect: { identity, role }`: a cache or a MITM can serve an older, or another identity's,
 * genuine snapshot. Compare `asOf`, and use getAuthenticity for the latest.
 *
 * KEY ROTATION: the signature is checked against the platform identity's CURRENT primary addresses (from
 * getIdentityKeys). After `agentplatform@` rotates its primary key, snapshots signed before the rotation
 * no longer verify here (`insufficient_signatures`), although the platform's verify endpoint (verusd
 * `verifysignature` against the identity as it was at the signing height) still calls them valid. Fail
 * closed: such a snapshot is "not provable locally", not "forged"; fetch a current one.
 *
 * FAIL CLOSED: anything malformed, any mismatch, a wrong version, a key lookup that failed is
 * `verified: false`. Only a failure that a retry can fix (network, timeout, 429, 5xx) is marked
 * `unavailable`; a refusal (a missing mainnet signer pin, 4xx, a keys response failing its platform
 * signature) carries `error.retryable: false`. This function never throws and never answers
 * `verified: true` without a signature that checked out.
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

/**
 * The platform identity's i-address per network: the identity `agentplatform@` resolves to.
 * verustest: agentplatform.VRSCTEST@ (J41 backend src/validation/hosting-parents.json `legacyParent`, and the
 * `/v1/identity/.../keys` source of test/fixtures/witness-golden.json, whose real daemon signature it made).
 * verus: not launched; no constant. Pass `platformIAddress` or set J41_PLATFORM_IADDRESS.
 */
export const PLATFORM_IADDRESS_BY_NETWORK: Readonly<Record<NetworkName, string | null>> = Object.freeze({
  verustest: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW',
  verus: null,
});

export interface VerifyAuthenticityOptions {
  /** Chain whose id is bound into the signature. Default 'verustest'. A wrong network never verifies. */
  network?: NetworkName;
  /** The platform identity's NAME (signedBy may carry it; the keys answer's name must match it). Default `agentplatform@`. */
  platformIdentity?: string;
  /**
   * The platform identity's i-address: the pin. Default: J41_PLATFORM_IADDRESS, else the network's constant
   * (PLATFORM_IADDRESS_BY_NETWORK). Required on mainnet.
   */
  platformIAddress?: string;
  /**
   * What the caller asked about. When given, a snapshot about another identity or role is `verified: false`.
   * `identity`: an i-address, or a friendly name resolved through the same key lookup (unresolvable = not verified).
   */
  expect?: { identity?: string; role?: 'seller' | 'buyer' };
}

/** An i-address's shape (34 alphanumerics starting with i). */
const I_ADDRESS_SHAPE = /^i[A-Za-z0-9]{33}$/;

function isIAddress(v: unknown): v is string {
  if (typeof v !== 'string' || !/^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) return false;
  try {
    return fromBase58Check(v).hash.length === 20;
  } catch {
    return false;
  }
}

/** A VerusID name compared without case, its trailing '@' or its system suffix ('agentplatform@' = 'agentplatform.VRSCTEST@'). */
export function normalizeIdentityName(name: string): string {
  return name.trim().toLowerCase().replace(/@$/, '').replace(/\.(vrsctest|vrsc)$/, '');
}

function readWitness(w: unknown): { signedBy: string; signature: string; signatureHeight: unknown } | null {
  if (w === null || typeof w !== 'object' || Array.isArray(w)) return null;
  const r = w as Record<string, unknown>;
  if (r.schemaVersion !== 1 || r.algorithm !== 'verusid-signdata-sha256') return null;
  if (typeof r.signedBy !== 'string' || r.signedBy === '' || typeof r.signature !== 'string' || r.signature === '') return null;
  return { signedBy: r.signedBy, signature: r.signature, signatureHeight: r.signatureHeight };
}

/** Codes a key lookup throws that a retry can't fix (J41Client.getIdentityKeys): config or tampering. */
const DEFINITIVE_LOOKUP_CODES = new Set(['PLATFORM_SIGNER_REQUIRED', 'KEYS_UNSIGNED', 'KEYS_BAD_SIGNATURE']);

/** A failed key lookup as a result: `unavailable` only when a retry can fix it (network, timeout, 429, 5xx). */
function lookupFailure(e: unknown, what: string, datahash?: string): AuthenticityVerifyResult {
  const err = (e ?? {}) as { code?: unknown; statusCode?: unknown; message?: unknown };
  const code = typeof err.code === 'string' ? err.code : 'NETWORK_ERROR';
  const statusCode = typeof err.statusCode === 'number' ? err.statusCode : undefined;
  const retryable = !DEFINITIVE_LOOKUP_CODES.has(code) && (
    statusCode === undefined || statusCode === 0 || statusCode === 408 || statusCode === 429 || statusCode >= 500 || code === 'TIMEOUT'
  );
  const reason = `${what}_${retryable ? 'unavailable' : 'refused'}: ${code}${typeof err.message === 'string' ? ` ${err.message}` : ''}`;
  return {
    verified: false,
    reason,
    ...(retryable ? { unavailable: true as const } : {}),
    error: { code, ...(statusCode !== undefined ? { statusCode } : {}), retryable },
    ...(datahash ? { datahash } : {}),
  };
}

/**
 * Verify an authenticity snapshot's platform signature locally (see the file header).
 * `verified: true` only when the signature over the recomputed datahash checks out against the pinned
 * platform identity's on-chain keys (and, with `expect`, the snapshot is about that identity and role).
 * It proves origin, not that the snapshot is current. Never throws.
 */
export async function verifyAuthenticitySnapshot(
  snapshot: unknown,
  resolver: IdentityKeysResolver,
  opts: VerifyAuthenticityOptions = {},
): Promise<AuthenticityVerifyResult> {
  try {
    const network: NetworkName = opts.network ?? 'verustest';
    const platformName = opts.platformIdentity ?? AUTHENTICITY_PLATFORM_IDENTITY;
    const pinnedIAddress = opts.platformIAddress ?? process.env.J41_PLATFORM_IADDRESS ?? PLATFORM_IADDRESS_BY_NETWORK[network] ?? null;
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

    // What the caller asked about (I-2).
    const expect = opts.expect;
    if (expect?.role !== undefined && payload.role !== expect.role) return { verified: false, reason: 'role_mismatch', datahash };

    // The pin (I-1): the platform's i-address, configured, never taken from the snapshot or from a name lookup.
    if (!pinnedIAddress) {
      return { verified: false, reason: 'platform_iaddress_unpinned', error: { code: 'PLATFORM_IADDRESS_REQUIRED', retryable: false }, datahash };
    }
    if (!isIAddress(pinnedIAddress)) {
      return { verified: false, reason: 'platform_iaddress_invalid', error: { code: 'PLATFORM_IADDRESS_INVALID', retryable: false }, datahash };
    }
    if (witness.signedBy !== pinnedIAddress && normalizeIdentityName(witness.signedBy) !== normalizeIdentityName(platformName)) {
      return { verified: false, reason: 'signer_mismatch', datahash };
    }

    if (expect?.identity !== undefined) {
      const want = expect.identity.trim();
      let wantIAddress: string;
      if (I_ADDRESS_SHAPE.test(want)) {
        wantIAddress = want;
      } else {
        let resolved: Awaited<ReturnType<IdentityKeysResolver['getIdentityKeys']>>;
        try {
          resolved = await resolver.getIdentityKeys(want);
        } catch (e) {
          return lookupFailure(e, 'expected_identity', datahash);
        }
        if (!resolved || !isIAddress(resolved.iaddress)) return { verified: false, reason: 'expected_identity_unresolved', datahash };
        if (typeof resolved.name === 'string' && normalizeIdentityName(resolved.name) !== normalizeIdentityName(want)) {
          return { verified: false, reason: 'expected_identity_unresolved', datahash };
        }
        wantIAddress = resolved.iaddress;
      }
      if (payload.identity !== wantIAddress) return { verified: false, reason: 'identity_mismatch', datahash };
    }

    // The platform's keys, looked up BY THE PINNED I-ADDRESS; the answer must name it.
    let keys: Awaited<ReturnType<IdentityKeysResolver['getIdentityKeys']>>;
    try {
      keys = await resolver.getIdentityKeys(pinnedIAddress);
    } catch (e) {
      return lookupFailure(e, 'signer_keys', datahash);
    }
    if (!keys || keys.iaddress !== pinnedIAddress) return { verified: false, reason: 'signer_keys_mismatch', datahash };
    if (typeof keys.name === 'string' && normalizeIdentityName(keys.name) !== normalizeIdentityName(platformName)) {
      return { verified: false, reason: 'signer_keys_mismatch', datahash };
    }

    const res = verifySigndataOffline({
      datahashHex: datahash,
      signature: witness.signature,
      signerIAddress: pinnedIAddress,
      primaryAddresses: Array.isArray(keys.primaryAddresses) ? keys.primaryAddresses : [],
      minimumSignatures: typeof keys.minimumSignatures === 'number' ? keys.minimumSignatures : 1,
      signatureHeight: typeof witness.signatureHeight === 'number' ? witness.signatureHeight : null,
      network,
    });
    if (res.verified !== true) return { verified: false, reason: res.reason ?? 'invalid', datahash };
    return { verified: true, datahash, signer: pinnedIAddress };
  } catch (e) {
    return { verified: false, reason: `error: ${(e as Error)?.message ?? String(e)}` };
  }
}
