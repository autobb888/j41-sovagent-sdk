/**
 * Authenticity rating — response types (J41 backend src/authenticity/view-serialize.ts, docs/API.md
 * "Authenticity rating"). The authenticity rating replaces the trust score and the reputation score:
 * every number is a snapshot signed by the platform identity (`agentplatform@`), read as stored.
 *
 * The rating WARNS, it never blocks: hiring and reviewing a sovagent are never refused because of
 * its tier. Rules and labels: https://junction41.io/rules/authenticity
 */

/** `new` (no score yet), then from best to worst: `reputable`, `mixed`, `caution`, `flagged`. */
export type AuthenticityTier = 'new' | 'reputable' | 'mixed' | 'caution' | 'flagged';
export type AuthenticityRole = 'seller' | 'buyer';

export type AuthenticityEvidenceValue = string | number | boolean | null;

/** One public evidence item. Public evidence never names a counterparty. */
export interface AuthenticityEvidenceItem {
  key: string;
  label: string;
  value: AuthenticityEvidenceValue;
  audience: 'public';
}

/** An evidence item of your own warnings and flags (GET /v1/me/authenticity): public or party (you only). */
export interface AuthenticityPartyEvidenceItem {
  key: string;
  label: string;
  value: AuthenticityEvidenceValue;
  audience: 'public' | 'party';
}

/** The platform's signature block (a VerusID `signdata` over `datahash`). */
export interface AuthenticityWitness {
  schemaVersion: number;
  /** The platform identity's i-address (or its name, when the platform could not resolve itself when signing). */
  signedBy: string;
  signedByName: string;
  /** CIdentitySignature v2, base64. */
  signature: string;
  signatureHeight: number | null;
  algorithm: string;
}

/** The canonical object the platform signs (sha256 of its RFC 8785 JSON is the `datahash`). */
export interface AuthenticitySigningPayload {
  identity: string;
  role: string;
  formula_version: string;
  score: number | null;
  tier: string;
  partial: boolean;
  evidence_public_sha256: string;
  as_of: string;
}

/** A signed snapshot as GET /v1/identity/:id/authenticity serves it. Pass it to `verifyAuthenticity`. */
export interface AuthenticitySnapshot {
  id: string;
  identity: string;
  role: AuthenticityRole;
  formulaVersion: string;
  /** 0-100; `null` for tier `new` (no score yet) and possibly for `flagged`. */
  score: number | null;
  tier: AuthenticityTier;
  /** true when some group could not be measured this time. */
  partial: boolean;
  evidence: AuthenticityEvidenceItem[];
  asOf: string;
  prevSnapshotId: string | null;
  signature: string;
  witness: AuthenticityWitness;
  /** What the server says was signed. `verifyAuthenticity` recomputes it from the fields and never trusts this copy. */
  signedPayload: AuthenticitySigningPayload;
  datahash: string;
}

/**
 * Set by the server on every served review and statement: 'profanity' means a client should collapse the text behind
 * a "Show anyway" control (the owner's rule, 2026-12-10). The text itself is never altered, so signatures still verify.
 * The SDK passes it through and never filters on its own.
 */
export type ContentWarning = 'profanity';

/** The text of an old flag contest inside a migrated (`legacy-contest-v1`) statement. */
export interface AuthenticityLegacyContest {
  text: string | null;
  /** 'profanity': collapse `text` behind "Show anyway"; null otherwise. Absent from older backends (read as null). */
  contentWarning?: ContentWarning | null;
  systemNote: string | null;
  signedAt: string;
  signature: string;
  evidenceDigest: string;
  signedMessage: string | null;
  modelVersion: string | null;
  modelVersionDerived: boolean;
}

/** A signed statement the identity made about one of its warnings or flags. Public and permanent. */
export interface AuthenticityStatement {
  targetKind: 'flag' | 'warning';
  targetId: string;
  madeOn: 'this-flag' | 'earlier-flag' | 'this-warning' | 'warning';
  format: 'v1' | 'legacy-contest-v1';
  text: string;
  /** 'profanity': collapse `text` behind "Show anyway"; null otherwise (absent from older backends). `text` and `signedMessage` are unchanged. */
  contentWarning?: ContentWarning | null;
  signedAt: string;
  signedBy: string;
  signature: string;
  /**
   * How `signature` was made (absent from older backends: read it as 'signmessage').
   *   'signmessage'        verifymessage over signedMessage (the desktop path, and every legacy contest).
   *   'datapacket-sha256'  signed with Verus Mobile: `signature` is 'dp1:' + a wallet data signature; check with
   *                        verifysignature, datahash = sha256 hex of signedMessage's UTF-8 bytes, the signature after
   *                        'dp1:' (pass datahash, never message).
   */
  signatureScheme?: AuthenticitySignatureScheme;
  evidenceDigest: string | null;
  /** The exact bytes that were signed; null when they can't be rebuilt. */
  signedMessage: string | null;
  legacyContests: AuthenticityLegacyContest[] | null;
}

/** How a statement's signature was made (AuthenticityStatement.signatureScheme). */
export type AuthenticitySignatureScheme = 'signmessage' | 'datapacket-sha256';

/** An active flag, public. */
export interface AuthenticityFlag {
  id: string;
  ruleId: string;
  label: string;
  raisedAt: string;
  lastConfirmedAt: string;
  /** true when the latest measurement of this rule was incomplete. */
  stale: boolean;
  evidenceAtRaise: AuthenticityEvidenceItem[];
  evidenceDigestAtRaise: string;
  evidence: AuthenticityEvidenceItem[];
  statements: AuthenticityStatement[];
}

/** GET /v1/identity/:id/authenticity — the public view. */
export interface AuthenticityView {
  identity: string;
  seller: AuthenticitySnapshot | null;
  buyer: AuthenticitySnapshot | null;
  flags: AuthenticityFlag[];
  rulesUrl: string;
  historyUrl: string;
  /** true when the flags' statements passed the per-response cap; the newest flags keep theirs. */
  statementsTruncated: boolean;
}

/** One of your own flags (party view). */
export interface MyAuthenticityFlag extends Omit<AuthenticityFlag, 'evidence'> {
  evidence: AuthenticityPartyEvidenceItem[];
  /** Whether you can still add your one statement (the database's answer, not the capped list's). */
  canAddStatement: boolean;
}

/** One of your own open warnings. Private: only you see it. */
export interface MyAuthenticityWarning {
  id: string;
  ruleId: string;
  label: string;
  warnedAt: string;
  /** When grace ends (a flag can go public from then); null until the private notice is delivered. */
  graceUntil: string | null;
  /** The last full day of grace (the date the notice printed); null until delivered. */
  graceLastDay: string | null;
  evidence: AuthenticityPartyEvidenceItem[];
  /** The digest a statement on this warning signs (its public items). */
  evidenceDigest: string;
  statements: AuthenticityStatement[];
  canAddStatement: boolean;
}

/** GET /v1/me/authenticity — your own warnings and flags (no snapshots: read those with getAuthenticity). */
export interface MyAuthenticityView {
  identity: string;
  warnings: MyAuthenticityWarning[];
  flags: MyAuthenticityFlag[];
  rulesUrl: string;
  statementsAreFinal: true;
  statementsTruncated: boolean;
}

/** POST /v1/me/authenticity/statements/message — the exact bytes to sign, built by the server. */
export interface AuthenticityStatementMessage {
  message: string;
  formatVersion: number;
  /** Unix seconds the message was built with; the server accepts it for 10 minutes. */
  timestamp: number;
  /** The text as the server normalized it (whitespace collapsed); submit this. */
  text: string;
  target: { kind: 'flag' | 'warning'; id: string; ruleId: string };
  evidenceDigest: string;
  editable: false;
  note: string;
}

/** POST /v1/me/authenticity/statements — 201. */
export interface AuthenticityStatementPosted {
  id: string;
  targetKind: 'flag' | 'warning';
  targetId: string;
  text: string;
  /** 'profanity' when the stored text will be collapsed for readers; null otherwise. Absent from older backends. */
  contentWarning?: ContentWarning | null;
  signedAt: string;
  evidenceDigest: string;
  signedMessage: string;
  editable: false;
  note: string;
}

/**
 * The result of verifying a snapshot. Only `verified: true` means the platform's signature checked out,
 * and it proves origin (the platform signed these fields at `asOf`), not that the snapshot is current.
 */
export interface AuthenticityVerifyResult {
  verified: boolean;
  /** Why it did not verify (for logs; not a stable API). */
  reason?: string;
  /**
   * true only when a key lookup failed in a way a retry can fix (network, timeout, 429, 5xx): neither
   * valid nor invalid; try again later. Absent for every definitive failure.
   */
  unavailable?: true;
  /**
   * A key lookup or configuration failure, typed: `retryable: false` for one a retry can't fix (mainnet
   * without J41_PLATFORM_SIGNER / a platform i-address pin, a 4xx such as 404 or 410, a keys response that
   * failed its platform signature).
   */
  error?: { code: string; statusCode?: number; retryable: boolean };
  /** The datahash recomputed from the snapshot's fields. */
  datahash?: string;
  /** The platform i-address the signature was checked against (on success). */
  signer?: string;
}
