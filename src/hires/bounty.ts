/**
 * The steps around a bounty in signed lines: its line when it is posted, and at the award one order for each winner. Nothing that Junction41
 * says is signed unseen: the bounty is held against the line that its poster signed, and each listing against its own hash.
 */
import { randomBytes } from 'node:crypto';
import { J41Error } from '../client/index.js';
import { hireAmount } from '../sealed-hire/format/fields.js';
import { bountyHash, bountyWords, buildBountyV1, isTextOfBounty, readBountyV1 } from '../signing/bounty-v1.js';
import { buildBountyAwardMessage } from '../signing/messages.js';
import { wordsHash } from '../signing/hire-v1.js';
import { checkedOrderFacts, newOrder, READS_HIRE, type OrderFacts } from './order.js';

/** Of a chosen applicant who can be hired. `order`: what an order of the listing that they applied with has to name. */
export interface BountyWinner { applicantId: string; applicant: string; serviceId: string; order: OrderFacts }
/** Of one who can't be hired any more, and why. */
export interface RefusedWinner { applicantId: string; applicant: string; code: string; message: string }
/** What GET /v1/bounties/:id/orders says of the applicants that the poster has chosen. `line`: the bounty's own, null for one that was posted in the form of before. */
export interface BountyOrders { line: string | null; winners: BountyWinner[]; refused: RefusedWinner[] }

/** What the award came to. `refused`: who was signed for and couldn't be hired any more when it arrived. The others are hired. */
export interface AwardResult {
  bountyId: string; status: string; jobsCreated: string[];
  /** What the winners get, all together. Junction41's part comes on top: `feeEach` for each of them, and both for all is `totalWithFees`. An older server names only the first. */
  totalCost: number; feeEach?: number; totalWithFees?: number;
  /** Who fell out after the signature: their place in the bounty is gone, and they can be hired directly. */
  refused?: RefusedWinner[];
}

/** What the award needs of a bounty (GET /v1/bounties/:id). `applications`: whom the poster chose from. */
export interface AwardedBounty {
  id: string; title: string; description: string; amount: number | string; currency: string; max_claimants: number; line?: string | null;
  applications: ReadonlyArray<{ id: string; applicant_verus_id: string }>;
}

/** What the poster signs: a text for each winner, and one more for those whose program doesn't read an order yet. */
export interface Award {
  /** What each winner is hired for. */
  words: string;
  /** Each has its own signature. */
  orders: Array<{ applicantId: string; line: string }>;
  /** For the others, all together in the text of before. Null: there are none. */
  before: { applicantIds: string[]; listings: Array<{ applicantId: string; serviceId: string; termsHash: string | null }>; message: string; timestamp: number } | null;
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

const differs = (what: string): J41Error => new J41Error(`What Junction41 says about this bounty isn't what its poster signed: ${what}. Nothing was signed and nobody was awarded.`, 'BOUNTY_DIFFERS', 409);

/** The hash of the bounty's line, if everything that Junction41 says of the bounty stands in it. */
function hashOfSigned(bounty: AwardedBounty, from: string): string {
  const line = readBountyV1(bounty.line!);
  if (line.from !== from) throw differs('somebody else posted it');
  if (!isTextOfBounty(line, bounty.title, bounty.description)) throw differs('the title or the description is another one');
  if (hireAmount(bounty.amount) !== line.amount || bounty.currency !== line.currency) throw differs('the price is another one');
  if (bounty.max_claimants !== line.winners) throw differs('it can have another number of winners');
  return bountyHash(bounty.line!);
}

/** The facts, if they are about the applicants that were asked for, each of them once. */
export function checkedBountyOrders(facts: BountyOrders, applicantIds: readonly string[]): BountyOrders {
  const named = [...facts.winners, ...facts.refused].map((one) => one.applicantId).sort();
  if (JSON.stringify(named) !== JSON.stringify([...applicantIds].sort())) throw differs('it names other applicants than the chosen ones');
  return facts;
}

/**
 * The texts for the award to the `winners` of `facts`. Those that Junction41 refused aren't in it: say who they are and why before anything is
 * signed. A bounty that was posted in the form of before is awarded in it.
 *
 * @throws J41Error `BOUNTY_DIFFERS`, `ORDER_FACTS_WRONG` (a listing), `NO_WINNER`. Nothing is made then.
 */
export function newAward(p: { from: string; bounty: AwardedBounty; facts: BountyOrders; sovguardToBuyer: 'j41' | null; now: number }): Award {
  const { bounty, facts } = p;
  if (!facts.winners.length) throw new J41Error('None of the chosen applicants can be hired now. Nothing was signed and nobody was awarded.', 'NO_WINNER', 409);
  if ((bounty.line ?? null) !== (facts.line ?? null)) throw differs('its two answers don\'t name the same line');
  if (facts.winners.length > bounty.max_claimants) throw differs('these are more than it has room for');
  const named = bounty.line ? hashOfSigned(bounty, p.from) : null;
  const words = bountyWords(bounty.title, bounty.description);
  const orders: Award['orders'] = [];
  const others: BountyWinner[] = [];
  for (const winner of facts.winners) {
    if (bounty.applications.find((one) => one.id === winner.applicantId)?.applicant_verus_id !== winner.applicant) throw differs('an application is somebody else\'s');
    const order = checkedOrderFacts(winner.order, winner.applicant);
    if (named === null || !order.reads.includes(READS_HIRE)) others.push(winner);
    else orders.push({ applicantId: winner.applicantId, line: newOrder({ from: p.from, facts: order, words, amount: bounty.amount, currency: bounty.currency, sovguardToBuyer: p.sovguardToBuyer, now: p.now, bountyHash: named }).line });
  }
  return {
    words, orders,
    before: others.length ? {
      applicantIds: others.map((one) => one.applicantId), timestamp: p.now, message: buildBountyAwardMessage(bounty.id, others.map((one) => one.applicant), p.now),
      listings: others.map((one) => ({ applicantId: one.applicantId, serviceId: one.serviceId, termsHash: one.order.termsHash })),
    } : null,
  };
}
