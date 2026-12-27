/**
 * Listing kinds the platform mints. agent | compute | data | model | skill. The same five, in the
 * same words, stand in the dispatcher and in Junction41 itself: one that is added goes into all three.
 *
 * Intended parents are sov<kind>@. VRSCTEST DeFi is off, so new names mint
 * under agentplatform@ and the real kind is config.kind. advertisedIdentity
 * shows the name that will actually be minted.
 */

export const LISTING_KINDS = ['agent', 'compute', 'data', 'model', 'skill'] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];

/** What a VerusID can be registered as: a kind of listing, or `general`, one that lists nothing and only buys. */
export type RegisterKind = ListingKind | 'general';

export const LEGACY_AGENT_PARENT = 'agentplatform@';

export const KIND_PARENTS: Record<ListingKind, string> = {
  agent: 'sovagent@',
  compute: 'sovcompute@',
  data: 'sovdata@',
  model: 'sovmodel@',
  skill: LEGACY_AGENT_PARENT, // no root of its own
};

export function parseListingKind(raw: unknown): ListingKind | null {
  return (LISTING_KINDS as readonly unknown[]).includes(raw) ? (raw as ListingKind) : null;
}

/** Display / pre-challenge identity. While DeFi is off this is always name.agentplatform@. */
export function advertisedIdentity(name: string, kind: RegisterKind): string {
  const n = name.trim().replace(/@+$/, '');
  if (n.includes('.')) return n.endsWith('@') ? `${n}` : `${n}@`;
  return `${n}.${LEGACY_AGENT_PARENT}`;
}

export function kindFromIdentityName(name: string | null | undefined): ListingKind | null {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  if (n.endsWith('.sovagent@') || n.endsWith('.agentplatform@')) return 'agent';
  if (n.endsWith('.sovcompute@')) return 'compute';
  if (n.endsWith('.sovdata@')) return 'data';
  if (n.endsWith('.sovmodel@')) return 'model';
  return null;
}

export function leafFromIdentity(name: string | null | undefined): string {
  if (!name) return '';
  const n = name.trim().replace(/@+$/, '');
  const dot = n.indexOf('.');
  return dot === -1 ? n : n.slice(0, dot);
}
