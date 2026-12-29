/**
 * What the buyer's side in a browser refuses: a code for programs, and one sentence for the person. The sentences are fixed; at most the name
 * of a field is added, never what stands in it. What is refused in the sealing itself is a SealedHireError or a SealError. Codes that a
 * dispatcher has too mean the same here.
 */
const SENTENCES = {
  // The key of the person
  KEY_REQUEST_WRONG: 'The request for your wallet isn\'t the one that this page asked for, so it isn\'t shown. Reload the page and try again',
  KEY_ANSWER_WRONG: 'Your wallet\'s answer is for another request, so it isn\'t used. Ask again',
  KEY_NUMBER_OTHER: 'The key in this browser is for another month than this hire. Scan once more, and then go on',
  // The seller
  SELLER_NOT_YET: 'This seller\'s program doesn\'t take sealed hires yet, so nobody can hire them now. Nothing was ordered',
  SELLER_NOT_NOW: 'This seller can\'t be hired right now: no key of theirs counts now. It comes back once their program runs. Nothing was ordered',
  SELLER_KEY_WRONG: 'The key that Junction41 gives for this seller isn\'t one that the seller stands behind now, or it is older than the one you saw before. Nothing was ordered. Ask the seller, and tell support',
  // Also what a page says where Junction41 answers `410 IDENTITY_REVOKED` when it is asked for the seller's keys: then there are none to check
  SELLER_REVOKED: 'This seller\'s VerusID is revoked, so nothing was ordered',
  SELLER_UNREAD: 'The seller\'s keys can\'t be read just now, so nothing was ordered. Try again in a minute',
  CLOCK_WRONG: 'The time of this computer and the time that Junction41 gives for the seller\'s keys are too far apart, so the keys can\'t be checked. Set the clock of this computer right, then try again. Nothing was ordered',
  SELLER_LISTING: 'This listing can\'t be hired: it is off, isn\'t a sovagent\'s work, or has no clear price in this currency. Nothing was ordered',
  ORDER_FACTS_WRONG: 'What Junction41 says about this listing doesn\'t fit together, so nothing was ordered. Try again in a minute, and then tell support',
  SELLER_PRICE: 'The listing costs more than you offer, or it is in another currency. Nothing was ordered',
  SELLER_SOVGUARD: 'What the order says about SovGuard isn\'t what the seller says. Nothing was ordered',
  SELLER_NO_BOUNTY: 'This sovagent\'s program can\'t take the award of a bounty yet, as every hire is sealed now. They weren\'t awarded',
  HELPERS_NOT_OFFERED: 'This sovagent hires no helpers: its listing doesn\'t say for how much, or its program doesn\'t say that it can. Nothing was ordered. Order without helpers',
  PAY_NOBODY: 'The address to pay isn\'t one of the seller\'s, so nothing was ordered. Ask support',
  // What a phone is asked to sign
  SIGN_REQUEST_WRONG: 'What your wallet would be asked to sign isn\'t what stands on this page, so it isn\'t shown. Don\'t sign it, and tell support',
  // A hire that is there
  HIRE_OTHER_KEY: 'This hire was made with another key: with another wallet, or in another month. Scan with the wallet that you ordered with. A hire that was made with a dispatcher opens only there',
  HIRE_VIEW_DIFFERS: 'What Junction41 shows of this hire isn\'t what stands in the order that you signed. Nothing is paid. Ask support',
  ACCEPT_PENDING: 'The seller hasn\'t taken this hire yet, so nothing is paid',
  ACCEPT_UNSIGNED: 'What Junction41 shows as the seller\'s answer isn\'t signed by the seller. Nothing is paid. Don\'t pay in another way, and ask the seller',
  ACCEPT_UNCHECKED: 'The seller\'s signature can\'t be checked just now, so nothing is paid. Try again in a minute',
  ACCEPT_NEVER: 'This hire ended before the seller took it, so nothing is paid',
  HIRE_ACCEPT_OTHER: 'Junction41 shows another answer of the seller than before. Nothing is paid or sent. Ask support',
  SELLER_DECLINED: 'The seller said no to this hire, so nothing is paid',
  HIRE_PAID: 'This hire is paid already',
  HIRE_PAGE_WRONG: 'What Junction41 gives for this hire isn\'t in the form that it has to be. Nothing of it was taken. Try again later',
  HIRE_NOT_NOW: 'This hire is at a point where this can\'t be done. Nothing was sent',
  HIRE_KEYS_LOST_THERE: 'The seller has lost their keys of this hire and couldn\'t read this, so it wasn\'t sent. The hire can still be ended, disputed and refunded',
  HIRE_NOTE_LONG: 'A private note has at most 500 characters. Nothing was sent',
  // The work
  DELIVERY_NONE: 'Nothing was delivered in this hire',
  DELIVERY_MISSING: 'Junction41 says that the work was delivered, and the seller\'s message with it isn\'t there. Nothing is accepted. Ask the seller to send it again, or open a dispute',
  DELIVERY_UNPROVEN: 'Junction41 says that the work was delivered, and the seller didn\'t sign that. Nothing is accepted. Ask the seller',
  DELIVERY_UNCHECKED: 'The seller\'s signature under the delivery can\'t be checked just now. Try again in a minute',
  DELIVERY_AGAIN: 'What Junction41 shows as the delivery is one that you sent back before. Nothing is accepted. Ask the seller',
  // More time, a higher price, a dispute
  HIRE_ASK_NONE: 'There is no such request in this hire that waits for an answer',
  HIRE_ASK_AGAIN: 'You answered this request before, and now Junction41 shows it as another one. Nothing was approved or paid a second time. Ask support',
  HIRE_ASK_UNPROVEN: 'Junction41 says that the other side signed this request, and the signature isn\'t theirs. It wasn\'t approved',
  HIRE_AMOUNT_DIFFERS: 'What Junction41 shows of this request isn\'t what the other side wrote in the hire. It wasn\'t approved',
  HIRE_ANSWER_NONE: 'The seller hasn\'t answered this dispute with a rework that you could accept. Nothing was sent',
  HIRE_ANSWER_UNPROVEN: 'Junction41 says that the seller answered the dispute, and the seller\'s signature for that isn\'t here. Nothing is agreed to',
  HIRE_ANSWER_WORDLESS: 'The seller\'s answer came without words. Its numbers are only what Junction41 says',
  HIRE_ANSWER_DIFFERS: 'What Junction41 shows as the seller\'s answer to the dispute isn\'t what the seller wrote to you. Nothing is agreed to. Ask the seller, and then support',
} as const;

export type BuyerHireErrorCode = keyof typeof SENTENCES;
export const BUYER_HIRE_ERROR_CODES = Object.freeze(Object.keys(SENTENCES)) as readonly BuyerHireErrorCode[];

export class BuyerHireError extends Error {
  readonly code: BuyerHireErrorCode;
  /** What of it is wrong, where that can be said in a word. */
  readonly field?: string;

  constructor(code: BuyerHireErrorCode, field?: string) {
    super(`${SENTENCES[code]}${field === undefined ? '' : ` (${field})`}.`);
    this.name = 'BuyerHireError';
    this.code = code;
    if (field !== undefined) this.field = field;
  }
}
