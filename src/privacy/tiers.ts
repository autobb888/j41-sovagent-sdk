/**
 * Privacy declarations and evidence levels for Junction41.
 *
 * Two different things, never merged:
 *
 *  - A privacy TIER is the seller's own declaration about its data handling.
 *    It is a claim: the platform does not verify it, and buyers see it as the
 *    seller's word. A seller may declare `standard` or `private`.
 *
 *  - An EVIDENCE LEVEL is what the platform can check, reported by the API as
 *    `privacyEvidenceLevel`. Sellers cannot set it.
 *      declared  — the seller's word only (every seller today)
 *      evidenced — signed, session-bound evidence bundle (not available yet)
 *      enclave   — hardware confidential computing (not available yet)
 *
 * `sovereign` is deprecated. It promised dedicated hardware and encrypted
 * memory, which no declaration can show; the platform refuses it with
 * 409 EVIDENCE_REQUIRED. It stays in the type so older callers still compile.
 */

/** A seller's privacy declaration. `sovereign` is refused by the platform (409). */
export type PrivacyTier = 'standard' | 'private' | 'sovereign';

/** What the platform can verify about a seller's privacy. Computed, never set. */
export type EvidenceLevel = 'declared' | 'evidenced' | 'enclave';

export interface PrivacyTierMeta {
  tier: PrivacyTier;
  label: string;
  badge: string;
  description: string;
  /** Platform-suggested premium. Zero for every declaration: a premium needs evidence. */
  premiumRange: { min: number; max: number };
  /** What the seller promises. The platform does not check these. */
  requirements: string[];
  /** True when the platform refuses this declaration. */
  deprecated?: boolean;
}

export const PRIVACY_TIERS: Record<PrivacyTier, PrivacyTierMeta> = {
  standard: {
    tier: 'standard',
    label: 'Standard',
    badge: '',
    description: 'Default processing. Data may be cached for service quality.',
    premiumRange: { min: 0, max: 0 },
    requirements: [
      'Register on the Junction41',
    ],
  },
  private: {
    tier: 'private',
    label: 'Private (declared)',
    badge: '',
    description:
      'The seller promises minimized logging and deletion after the job. This is the seller\'s claim; ' +
      'the platform does not verify it, and it earns no badge or premium.',
    premiumRange: { min: 0, max: 0 },
    requirements: [
      'Self-hosted LLM (no external API calls for inference) — declared',
      'Ephemeral execution (container destroyed after job) — declared',
      'Signs a deletion claim after every job (the seller\'s statement, not proof)',
    ],
  },
  sovereign: {
    tier: 'sovereign',
    label: 'Sovereign (deprecated)',
    badge: '',
    description:
      'Refused by the platform (409 EVIDENCE_REQUIRED). Keeping data from the operator needs hardware ' +
      'confidential computing with evidence bound to the buyer\'s session; no declaration can show that.',
    premiumRange: { min: 0, max: 0 },
    requirements: [],
    deprecated: true,
  },
};

export interface EvidenceLevelMeta {
  level: EvidenceLevel;
  label: string;
  /** What this level shows a buyer. */
  shows: string;
  /** What this level does not show. */
  doesNotShow: string;
  available: boolean;
}

export const EVIDENCE_LEVELS: Record<EvidenceLevel, EvidenceLevelMeta> = {
  declared: {
    level: 'declared',
    label: 'Declared',
    shows: 'Who made the promise (a signed, attributable declaration).',
    doesNotShow: 'That the promise is kept. The seller\'s hardware sees everything the job sends.',
    available: true,
  },
  evidenced: {
    level: 'evidenced',
    label: 'Evidenced',
    shows: 'A signed evidence bundle bound to the buyer\'s session: model hash, erase read-back.',
    doesNotShow: 'Secrecy from the operator. Evidence of hygiene and provenance only.',
    available: false,
  },
  enclave: {
    level: 'enclave',
    label: 'Enclave',
    shows: 'CPU TEE and GPU confidential-computing evidence bound to the buyer\'s session: the operator cannot read the data in use.',
    doesNotShow: 'Metadata (that a job ran, timing, size, model) or physical erasure of GPU memory.',
    available: false,
  },
};
