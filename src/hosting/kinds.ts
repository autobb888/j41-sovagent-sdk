/**
 * Listing kinds the platform mints. agent | compute | data | model | skill. The same five, in the
 * same words, stand in the dispatcher and in Junction41 itself: one that is added goes into all three.
 *
 * Each kind has a parent of its own, sov<kind>@. Junction41 makes new names under agentplatform@, with the kind in their content, and
 * advertisedIdentity shows the name that will actually be made. What a name sells by its parent is kindOfParent in src/keys/.
 */
import { PARENTS, kindOfParent, type KeyNetwork } from '../keys/index.js';

export const LISTING_KINDS = ['agent', 'compute', 'data', 'model', 'skill'] as const;
export type ListingKind = (typeof LISTING_KINDS)[number];

/** What a VerusID can be registered as: a kind of listing, or `general`, one that lists nothing and only buys. */
export type RegisterKind = ListingKind | 'general';

export const LEGACY_AGENT_PARENT = 'agentplatform@';

/** @deprecated Not where Junction41 makes a name today (advertisedIdentity). `PARENTS` has the five with their addresses. */
export const KIND_PARENTS = Object.fromEntries(PARENTS.map((parent) => [parent.kind, `${parent.name}@`])) as Record<ListingKind, string>;

export function parseListingKind(raw: unknown): ListingKind | null {
  return (LISTING_KINDS as readonly unknown[]).includes(raw) ? (raw as ListingKind) : null;
}

/** The name as it is shown before Junction41 answers. For now that is always name.agentplatform@. */
export function advertisedIdentity(name: string, kind: RegisterKind): string {
  const n = name.trim().replace(/@+$/, '');
  if (n.includes('.')) return n.endsWith('@') ? `${n}` : `${n}@`;
  return `${n}.${LEGACY_AGENT_PARENT}`;
}

/**
 * What kindOfParent says, and `agent` for every name below agentplatform@, whatever it sells.
 * @deprecated Ask `whoIs`, which reads what stands on a name below agentplatform@, or `kindOfParent`.
 */
export function kindFromIdentityName(name: string | null | undefined, network: KeyNetwork = 'verustest'): ListingKind | null {
  return name?.trim().toLowerCase().endsWith(`.${LEGACY_AGENT_PARENT}`) ? 'agent' : kindOfParent(name, network);
}

export function leafFromIdentity(name: string | null | undefined): string {
  if (!name) return '';
  const n = name.trim().replace(/@+$/, '');
  const dot = n.indexOf('.');
  return dot === -1 ? n : n.slice(0, dot);
}
