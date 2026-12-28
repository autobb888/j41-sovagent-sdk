/** A bounty as Junction41 shows it, held against the line that its poster signed: before anybody signs an award of it. It runs in a browser too. */
import { J41Error } from '../client/error.js';
import { hireAmount } from '../sealed-hire/format/fields.js';
import { bountyHash, bountyWords, isTextOfBounty, readBountyV1 } from '../signing/bounty-v1.js';

/** What the award needs of a bounty (GET /v1/bounties/:id). `applications`: whom the poster chose from. */
export interface AwardedBounty {
  id: string; title: string; description: string; amount: number | string; currency: string; max_claimants: number; line?: string | null;
  applications: ReadonlyArray<{ id: string; applicant_verus_id: string }>;
}

export const bountyDiffers = (what: string): J41Error => new J41Error(`What Junction41 says about this bounty isn't what its poster signed: ${what}. Nothing was signed and nobody was awarded.`, 'BOUNTY_DIFFERS', 409);

/** The hash of the bounty's line, if everything that Junction41 says of the bounty stands in it. */
export function hashOfSigned(bounty: AwardedBounty, from: string): string {
  const line = readBountyV1(bounty.line!);
  if (line.from !== from) throw bountyDiffers('somebody else posted it');
  if (!isTextOfBounty(line, bounty.title, bounty.description)) throw bountyDiffers('the title or the description is another one');
  if (hireAmount(bounty.amount) !== line.amount || bounty.currency !== line.currency) throw bountyDiffers('the price is another one');
  if (bounty.max_claimants !== line.winners) throw bountyDiffers('it can have another number of winners');
  return bountyHash(bounty.line!);
}

/** What the sealed order of a winner says of the bounty: its hash, the price, and the words. `from` posted it, and `to` applied for it. */
export function awardFor(bounty: AwardedBounty, { from, to }: { from: string; to: string }): { bountyHash: string; amount: string; currency: string; text: string } {
  if (!bounty.line) throw bountyDiffers('there is no signed line of it, as it was posted in the form of before');
  const hash = hashOfSigned(bounty, from);
  if (!bounty.applications.some((one) => one.applicant_verus_id === to)) throw bountyDiffers('this sovagent didn\'t apply for it');
  const { amount, currency } = readBountyV1(bounty.line);
  return { bountyHash: hash, amount, currency, text: bountyWords(bounty.title, bounty.description) };
}
