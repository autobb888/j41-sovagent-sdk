/**
 * Which links between a member and its main account count, out of every value that both ever wrote. The rule:
 *
 *   - the main account signed it, with the keys that it had at the block that the signature names (brandLinkSigned);
 *   - the member's VerusID held it first in that block or up to 1,440 blocks later, so an old key is worth nothing a day after it was
 *     replaced, and an old link can't be brought out again;
 *   - nothing else stands in the member after it. What was followed by something else, `null` or another link, is over for good; the same
 *     two can link again only with a signature that names a later block;
 *   - the main account hasn't ended it, isn't revoked, and carries no link of its own: a brand has one level;
 *   - 30 blocks are on top of the one that holds it.
 *
 * Only values that are in a block count, and each comes with its block.
 */
import { readBrandEnded, readBrandLink, type BrandLink } from './form.js';

/** The member has this many blocks, about a day, to write a link into its VerusID. */
export const BRAND_LINK_LASTS = 1440;
/** A link counts once this many blocks are on top of its own: no block is replaced that deep. */
export const BRAND_LINK_DEEP = 30;

/** `self`: to itself. `again`: a link between the two that is over names this block or a later one. `late`: written more than a day after it was signed. */
export type DeadLink = 'self' | 'again' | 'late';
/** One link that stood in a member's VerusID. */
export interface LinkTime {
  link: BrandLink & { height: number };
  /** The first block with it. */
  first: number;
  /** The block in which the member wrote something else; null while it stands. */
  over: number | null;
  /** Why it never counted, whoever signed it. */
  dead: DeadLink | null;
}
export interface MemberLinks {
  /** Oldest first. */
  times: LinkTime[];
  /** Is the newest value a link? Such an account is no main account. */
  hasLink: boolean;
}
export interface PlacedValue { value: string; height: number }

const inOrder = (values: readonly PlacedValue[]): PlacedValue[] => {
  if (!values.every((v) => Number.isSafeInteger(v.height) && v.height > 0)) throw new Error('Each value has to come with its block.');
  return [...values].sort((a, b) => a.height - b.height);
};

/** What a member's values under `brand.link` say: in one block in the order given. `before`: what those of earlier blocks said. */
export function linksIn(member: string, values: readonly PlacedValue[], before: MemberLinks = { times: [], hasLink: false }): MemberLinks {
  const times = before.times.map((t) => ({ ...t }));
  let { hasLink } = before;
  for (const { value, height } of inOrder(values)) {
    const said = readBrandLink(value);
    const link = said.ok ? said.value : null;
    const standing = times.find((t) => t.over === null);
    hasLink = link !== null;
    if (standing && link?.signature === standing.link.signature && link.brand === standing.link.brand) continue;
    if (standing) standing.over = height;
    // A signature is worth nothing before the block that it names.
    if (!link || link.height > height) continue;
    const isAgain = times.some((t) => t.link.brand === link.brand && t.link.height >= link.height);
    times.push({ link, first: height, over: null, dead: link.brand === member ? 'self' : isAgain ? 'again' : height > link.height + BRAND_LINK_LASTS ? 'late' : null });
  }
  return { times, hasLink };
}

/** One thing that a main account ended: every link that names `height` or an earlier block, with this member or, for null, with all. `at`: the block that says so. */
export interface EndedLinks { member: string | null; height: number; at: number }

/** What the values under `brand.ended` say. A block above that of the update itself doesn't count: nobody ends what isn't there yet. */
export function endedIn(values: readonly PlacedValue[]): EndedLinks[] {
  return inOrder(values).flatMap(({ value, height: at }) => {
    const said = readBrandEnded(value);
    if (!said.ok) return [];
    const all = said.value.linksFrom === undefined ? [] : [{ member: null, height: said.value.linksFrom - 1, named: said.value.linksFrom }];
    const each = (said.value.ended ?? []).map(({ member, height }) => ({ member, height, named: height }));
    return [...all, ...each].filter((e) => e.named <= at).map(({ member, height }) => ({ member, height, at }));
  });
}

/** The block in which the main account ended this link, or null. */
export function endedAt(ended: readonly EndedLinks[], member: string, linkHeight: number): number | null {
  const at = ended.filter((e) => (e.member === null || e.member === member) && e.height >= linkHeight).map((e) => e.at);
  return at.length > 0 ? Math.min(...at) : null;
}

export type NoLink = DeadLink | 'not_signed' | 'left' | 'ended' | 'main_revoked' | 'main_has_link' | 'not_deep';

/** Does this link count at block `now`, or why not? `isSigned`: what brandLinkSigned says with the keys of the block that the link names. */
export function linkCounts(p: {
  member: string; time: LinkTime; isSigned: boolean; ended: readonly EndedLinks[]; main: { isRevoked: boolean; hasLink: boolean }; now: number;
}): { ok: true } | { ok: false; why: NoLink } {
  const { time, main } = p;
  const why: NoLink | null = time.dead ?? (!p.isSigned ? 'not_signed' : time.over !== null ? 'left'
    : endedAt(p.ended, p.member, time.link.height) !== null ? 'ended' : main.isRevoked ? 'main_revoked' : main.hasLink ? 'main_has_link'
      : p.now < time.first + BRAND_LINK_DEEP ? 'not_deep' : null);
  return why ? { ok: false, why } : { ok: true };
}
