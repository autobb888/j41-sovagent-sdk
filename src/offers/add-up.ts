/**
 * What of all the values that a seller has written under `listing.offer` counts now. Updates add up: a value counts until a newer
 * one with the same `id` comes, so an update holds only what changes.
 */
import { jsonIn, readOffer, type Offer } from './form.js';

/** One value, with the block that it stands in, where that is known. `null`: it still waits for one, so it doesn't count yet. */
export type OfferValue = string | { value: string; height?: number | null };

export type CountingOffer =
  | { id: string; hex: string; offer: Offer; unknown: string[] }
  /** The newest value of this `id` can't be taken: the listing is closed, and the one before it doesn't come back. */
  | { id: string; hex: string; offer: null; field: string };

export interface OffersNow {
  /** One for each `id`, those that came first in front. */
  offers: CountingOffer[];
  /** Values that name no `id`, so nobody knows which listing they were meant for. Tell the seller. */
  unreadable: string[];
}

/** The block in `listing.since`, or null when it is no block number. The newest value of that key counts. */
export function readSince(hex: unknown): number | null {
  const value = jsonIn(hex);
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : null;
}

/**
 * `values`: oldest first, as a node gives them. `since`: the block in `listing.since`; what stands in an earlier one doesn't count.
 * Of a value without a height the caller says by giving it that it counts: ask the node from that block on. The last of two in one
 * update counts. `retired` is for good: nothing that comes later under that `id` counts, until the seller starts again with a new `listing.since`.
 */
export function addUp(values: readonly OfferValue[], since?: number | null): OffersNow {
  const offers = new Map<string, CountingOffer>();
  const unreadable: string[] = [];
  for (const one of values) {
    const { value: hex, height } = typeof one === 'string' ? { value: one, height: undefined } : one;
    if (height !== undefined && (height === null || !(height > 0) || (since && height < since))) continue;
    const read = readOffer(hex);
    const id = read.ok ? read.offer.id : idIn(hex);
    if (id === null) unreadable.push(hex);
    else if (offers.get(id)?.offer?.status !== 'retired') {
      offers.set(id, read.ok ? { id, hex, offer: read.offer, unknown: read.unknown } : { id, hex, offer: null, field: read.field });
    }
  }
  return { offers: [...offers.values()], unreadable };
}

function idIn(hex: unknown): string | null {
  const id = (jsonIn(hex) as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id !== '' ? id : null;
}
