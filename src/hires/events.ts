/**
 * The steps that stand in the log of a sealed hire: each signed step has to be this hire's, and signed by somebody who can take it. The signature
 * itself is checked by the caller. It runs in a browser too.
 */
import { costsOwner } from './answers.js';

/** How the signed text of each step begins. The answer and the yes to it have a second form, which names the money. */
const SIGNED: Readonly<Record<string, (ref: string) => string[]>> = {
  dispute_opened: (ref) => [`J41-DISPUTE|v:2|${ref}|`],
  dispute_answered: (ref) => [`J41-DISPUTE-RESPOND|Job:${ref}|`, `J41-DISPUTE-ANSWER|v:1|${ref}|`],
  rework_accepted: (ref) => [`J41-REWORK-ACCEPT|Job:${ref}|`, `J41-REWORK-YES|v:1|${ref}|`],
  dispute_withdrawn: (ref) => [`J41-DISPUTE-WITHDRAW|Job:${ref}|`],
  keys_lost: (ref) => [`J41-KEYS-LOST|v:2|${ref}|`],
};

export interface HireEvent { event: string; by: string; text: string | null; signature: string | null }

/**
 * Can this event be what it says? True for one that nobody signs. `owner`: whom somebody runs the seller for; what costs the owner money is the owner's
 * to say, and that is all that they sign in a hire.
 */
export function eventFits({ event, by, text, signature }: HireEvent, { ref, owner }: { ref: string; owner: string | null }): boolean {
  const begins = Object.hasOwn(SIGNED, event) ? SIGNED[event](ref) : null;
  if (text === null) return !begins;
  if (owner && (by === owner ? event !== 'dispute_answered' : event === 'dispute_answered' && costsOwner(text))) return false;
  return signature !== null && (begins ? begins.some((b) => text.startsWith(b)) : text.includes(ref));
}
