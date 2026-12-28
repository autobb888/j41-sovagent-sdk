/**
 * The steps around a bounty in signed lines: its line when it is posted, and at the award one sealed order for each winner. Nothing that Junction41
 * says is signed unseen: the bounty is held against the line that its poster signed, and each listing against its own hash.
 */
import { randomBytes } from 'node:crypto';
import { J41Error } from '../client/error.js';
import { BuyerHireError } from '../browser-hire/errors.js';
import { makeOrder, type OrderBody } from '../browser-hire/order.js';
import type { Seller } from '../browser-hire/seller.js';
import { personKeyNumber } from '../sealed-hire/format/person-key.js';
import type { RandomBytes } from '../sealed-hire/given.js';
import type { Derive } from '../sealed-hire/person-key.js';
import { bountyHash, buildBountyV1 } from '../signing/bounty-v1.js';
import { wordsHash } from '../signing/hire-v1.js';
import { bountyDiffers, hashOfSigned, type AwardedBounty } from './bounty-line.js';
import type { OrderFacts } from './order.js';

export type { AwardedBounty } from './bounty-line.js';

/** Of a chosen applicant who can be hired. `order`: what an order of the listing that they applied with has to name. */
export interface BountyWinner { applicantId: string; applicant: string; serviceId: string; order: OrderFacts }
/** Of one who can't be hired any more, and why. */
export interface RefusedWinner { applicantId: string; applicant: string; code: string; message: string }
/** What GET /v1/bounties/:id/orders says of the applicants that the poster has chosen. `line`: the bounty's own, null for one that was posted in the form of before. */
export interface BountyOrders { line: string | null; winners: BountyWinner[]; refused: RefusedWinner[] }

/** What the award came to. `refused`: who was signed for and couldn't be hired any more when it arrived. The others are hired. */
export interface AwardResult {
  bountyId: string;
  /** `awarded` once the bounty has all its winners. Until then it stays open, and others can be awarded later. */
  status: string;
  jobsCreated: string[];
  /** What the winners get, all together. Junction41's part comes on top: `feeEach` for each of them, and both for all is `totalWithFees`. An older server names only the first. */
  totalCost: number; feeEach?: number; totalWithFees?: number;
  /** Who fell out after the signature. Their place in the bounty is still open. */
  refused?: RefusedWinner[];
}

/** The sealed order of each winner. The poster signs `body.line` of each and sends the body with it: `ref` is the number of the hire. */
export interface Award {
  orders: Array<{ applicantId: string; ref: string; body: OrderBody }>;
  /** Who can't be hired sealed, and why. */
  refused: RefusedWinner[];
}

/** The line of a new bounty, and its hash. The title and the words go beside it exactly as they are here. */
export function newBounty(p: { from: string; title: string; words: string; amount: number | string; currency: string; winners: number; endsAt: number | null; now: number }): { line: string; hash: string } {
  for (const text of [p.title, p.words]) {
    if (typeof text !== 'string' || text === '' || text !== text.trim()) throw new J41Error('A bounty needs a title and a description, both without spaces or empty lines around them. Nothing was signed.', 'BOUNTY_TEXT', 400);
  }
  const nonce = randomBytes(32).toString('hex');
  const line = buildBountyV1({ from: p.from, nonce, titleHash: wordsHash(nonce, p.title), wordsHash: wordsHash(nonce, p.words), amount: p.amount, currency: p.currency, winners: p.winners, endsAt: p.endsAt, ts: p.now });
  return { line, hash: bountyHash(line) };
}

/** The facts, if they are about the applicants that were asked for, each of them once. */
export function checkedBountyOrders(facts: BountyOrders, applicantIds: readonly string[]): BountyOrders {
  const named = [...facts.winners, ...facts.refused].map((one) => one.applicantId).sort();
  if (JSON.stringify(named) !== JSON.stringify([...applicantIds].sort())) throw bountyDiffers('it names other applicants than the chosen ones');
  return facts;
}

/**
 * The award to the `winners` of `facts`: a sealed hire for each, for the words and the price of the bounty. There is no other award. `sellerOf` reads a
 * winner with readSeller. Whom it refuses, and whose program can't take the award, is in `refused`. Say who that is before anything is signed.
 *
 * @throws J41Error `BOUNTY_HAS_NO_LINE`, `BOUNTY_DIFFERS`. Nothing is made then.
 */
export async function newAward(p: {
  from: string; bounty: AwardedBounty; facts: BountyOrders; sellerOf: (winner: BountyWinner) => Promise<Seller>; derive: Derive; sovguardToBuyer: 'j41' | null; now: number; random?: RandomBytes;
}): Promise<Award> {
  const { bounty, facts, now } = p;
  if (!bounty.line) throw new J41Error('This bounty was posted in the form of before, without a signed line, and a sealed order can\'t name it. Nothing was signed and nobody was awarded. Post it again, or hire an applicant directly.', 'BOUNTY_HAS_NO_LINE', 409);
  if (bounty.line !== facts.line) throw bountyDiffers('its two answers don\'t name the same line');
  if (facts.winners.length > bounty.max_claimants) throw bountyDiffers('these are more than it has room for');
  hashOfSigned(bounty, p.from);
  const award: Award = { orders: [], refused: [] };
  for (const winner of facts.winners) {
    const { applicantId, applicant } = winner;
    if (bounty.applications.find((one) => one.id === applicantId)?.applicant_verus_id !== applicant) throw bountyDiffers('an application is somebody else\'s');
    try {
      const { ref, body } = await makeOrder({
        derive: p.derive, keyNumber: personKeyNumber(now), buyer: p.from, from: await p.sellerOf(winner), bounty, sovguardToBuyer: p.sovguardToBuyer, sovguardToSeller: null, now, random: p.random,
      });
      award.orders.push({ applicantId, ref, body });
    } catch (e) {
      if (!(e instanceof BuyerHireError)) throw e;
      award.refused.push({ applicantId, applicant, code: e.code, message: e.message });
    }
  }
  return award;
}
