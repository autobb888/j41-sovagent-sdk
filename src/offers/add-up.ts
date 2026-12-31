/**
 * What of all the values that a seller has written under `listing.offer` counts now. Updates add up: a value counts until a newer
 * one with the same `id` comes. So an update writes only what is new there: an old value that is written again is the newest.
 */
import { OFFER_KINDS, anyJsonIn, jsonIn, readOffer, type Offer, type OfferKind } from './form.js';

/** One value, with the block that it stands in. null, 0 or less: it still waits for one, so it doesn't count yet. */
export type OfferValue = string | { value: string; height?: number | null };

export type CountingOffer =
  | { id: string; hex: string; offer: Offer; unknown: string[] }
  /** The newest value of this `id` can't be taken: the listing is closed until a right one comes, and the one before it doesn't come back. */
  | { id: string; hex: string; offer: null; field: string };

export interface OffersNow {
  /** One for each `id`, those that came first in front. */
  offers: CountingOffer[];
  /** Values that name no `id`, so nobody knows which listing they were meant for. Tell the seller. */
  unreadable: string[];
}

/** The values that stand in a block, oldest first; in one block in the order given. Values are given all with their block, or all without. */
function inOrder(values: readonly OfferValue[], needsBlock: boolean): Array<{ hex: string; height: number }> {
  const all = values.map((one) => (typeof one === 'string' ? { hex: one, height: undefined } : { hex: one.value, height: one.height }));
  const isBare = !needsBlock && all.every((one) => one.height === undefined);
  if (!isBare && !all.every((one) => one.height === null || Number.isSafeInteger(one.height))) throw new Error('Each value has to come with its block: without it nobody can say which one is the newest.');
  return all.map(({ hex, height }) => ({ hex, height: isBare ? 1 : height ?? 0 })).filter((one) => one.height > 0).sort((a, b) => a.height - b.height);
}

/** The newest of the values of a key of which only the newest counts, as hex; undefined: none is in a block. For src/account/ as well. `needsBlock`: throws for values without theirs. */
export const newestOf = (values: readonly OfferValue[], needsBlock = false): string | undefined => inOrder(values, needsBlock).pop()?.hex;

/** The block in one value of `listing.since`, or null when it is no block number. A longer value isn't opened: it is none, and lists in lists would fill the stack. */
export function readSince(hex: unknown): number | null {
  const value = typeof hex === 'string' && hex.length <= 40 ? jsonIn(hex) : undefined;
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : null;
}

/**
 * What `listing.since` says, out of every value that it ever had: it counts until a newer one comes, also when later updates leave it
 * out. undefined: it was never written. null: the newest can't be read, and then no offer counts.
 */
export function sinceNow(values: readonly OfferValue[]): number | null | undefined {
  const newest = newestOf(values);
  return newest === undefined ? undefined : readSince(newest);
}

/**
 * `values`: all of them, in any order; their blocks decide, and in one block the last given. `since`: what sinceNow says. What stands in
 * an earlier block doesn't count; with null, or anything else that is no block, nothing does. Leave it out where it was never written.
 *
 * `retired` closes an `id` for as long as this `since` counts: nothing that comes later under it does. And an `id` keeps the kind of its
 * first right value: another kind closes it.
 *
 * `kind`: what kindOfParent says of the name. Below one of the five parents a name sells one kind, so an offer of another one closes its `id`.
 * Null, or left out: the parent is none of the five.
 */
export function addUp(values: readonly OfferValue[], since?: number | null, kind?: OfferKind | null): OffersNow {
  const offers = new Map<string, CountingOffer>();
  const kinds = new Map<string, OfferKind>();
  const unreadable: string[] = [];
  if (since !== undefined && !(Number.isSafeInteger(since) && since! > 0)) return { offers: [], unreadable };
  for (const { hex, height } of inOrder(values, since !== undefined)) {
    if (height < (since ?? 0)) continue;
    const read = readOffer(hex);
    const id = read.ok ? read.offer.id : idIn(hex);
    if (id === null) { unreadable.push(hex); continue; }
    if (offers.get(id)?.offer?.status === 'retired') continue;
    if (!read.ok) { offers.set(id, { id, hex, offer: null, field: read.field }); continue; }
    const its = OFFER_KINDS.find((k) => Object.hasOwn(read.offer, k))!;
    if (!kinds.has(id)) kinds.set(id, kind ?? its);
    offers.set(id, kinds.get(id) === its ? { id, hex, offer: read.offer, unknown: read.unknown } : { id, hex, offer: null, field: 'kind' });
  }
  return { offers: [...offers.values()], unreadable };
}

/** The `id` in a value that isn't taken: one that wants to end or change a listing closes it, however badly it is written. */
function idIn(hex: unknown): string | null {
  const id = (anyJsonIn(hex)?.value as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id !== '' ? id : null;
}
