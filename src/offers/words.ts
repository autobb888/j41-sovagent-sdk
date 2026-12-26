/**
 * The words of older listings (an entry of `agent.services`) and what they are called in an offer: the one table for it. Whoever
 * reads both forms goes through it. A word that isn't here is unknown, and closes a listing.
 */
export const NEW_WORDS = {
  serviceType: { agent: 'agent', 'api-endpoint': 'model', 'gpu-rental': 'compute', dataset: 'data' },
  status: { active: 'active', inactive: 'inactive', deprecated: 'retired' },
  /** Written as true and false there, not as words. */
  sovguard: { true: 'junction41', false: 'none' },
} as const;

type Words = typeof NEW_WORDS;

/** The word in an offer for one in an older listing, or null for one that nobody knows. What isn't there at all is for the caller. */
export function newWord<F extends keyof Words>(field: F, old: unknown): Words[F][keyof Words[F]] | null {
  const words: Words[F] = NEW_WORDS[field];
  return typeof old === (field === 'sovguard' ? 'boolean' : 'string') && Object.hasOwn(words, String(old)) ? words[String(old) as keyof Words[F]] : null;
}
