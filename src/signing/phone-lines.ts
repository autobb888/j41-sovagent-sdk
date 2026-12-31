/**
 * The lines that a phone shows beside the text of a sealed hire: beside the order, and beside each later step. The wallet signs them too, each on its own, so
 * no line is free text. They say what the signed texts say, and three things that don't stand there: the names of the two, who runs the seller, and what is
 * noted about them (PhoneAbout), each in a fixed sentence. A name has to belong to its address, and a warning has to be one of the sentences that there are (WarningFact).
 *
 * Whoever makes the request and the browser that shows it make them with this function, the browser with what it shows itself, and it refuses a request with
 * any other line. So the phone and the page say the same.
 *
 * The backend holds a byte-identical copy (scripts/export-hire-texts.mjs), and so does the website.
 */
import { HireTextError, hireFee, ofHire } from './hire-v1.js';
import { readMoreV1, readMoreYesV1, readReworkYesV1 } from './steps-v1.js';
import { bad } from '../sealed-hire/format/fields.js';
import type { OrderKind } from '../sealed-hire/format/order.js';
import { jobRef, parseDispute, parseHireLine, parseKeysLost, type HireLine } from '../sealed-hire/format/lines.js';
import { reviewOfStep, type StepReview } from './review-line.js';
import { isNameOf, nameBeside, type NameNetwork } from './verus-name.js';
import { warningSentence, type WarningFact } from './warning-words.js';

/**
 * Who the two of a hire are, as Junction41 says it and as the page shows it. All four have to be there, and null says that there is none: whoever
 * doesn't know whether something is noted about somebody can't make the lines.
 */
export interface PhoneAbout {
  sellerName: string | null;
  buyerName: string | null;
  /** Who runs the seller for its owner. */
  runBy: { host: string; hostName: string; owner: string; ownerName: string; warning: WarningFact[] | null; ownerWarning: WarningFact[] | null } | null;
  /** What is noted about the seller. */
  warning: WarningFact[] | null;
  /** What is hired, by the kind of the listing (orderKindOf). The signed line doesn't say it. Left out: a sovagent's work. */
  kind?: OrderKind;
}

interface KindWords { hire: string; whose: string; sealed: string; isUnread: boolean; done: string; again: string }
const OTHER = { done: 'You accept what you got.', again: 'You accept that they try again.' };
const MESSAGE = { sealed: 'Your message is encrypted.', isUnread: true };
/** How a kind is spoken of. `isUnread`: it can be said that Junction41 can't read it. Of data it knows price and size, which often tell what was bought, so nothing is promised there. */
const KIND_WORDS: Readonly<Record<OrderKind, KindWords>> = {
  work: { ...MESSAGE, hire: 'You hire', whose: 'who you hire', done: 'You accept the work.', again: 'You accept that they do the work again.' },
  computer: { ...MESSAGE, ...OTHER, hire: 'You rent a computer from', whose: 'who you rent from' },
  model: { ...MESSAGE, ...OTHER, hire: 'You buy the use of a model from', whose: 'who you buy from' },
  data: { ...OTHER, hire: 'You buy data or a skill from', whose: 'who you buy from', sealed: 'What you ask for is encrypted.', isUnread: false },
};
/** An award and helpers are for a sovagent's work alone. */
function wordsOf(p: HireLine, about: PhoneAbout): KindWords {
  const kind = about?.kind === undefined ? 'work' : about.kind;
  return Object.hasOwn(KIND_WORDS, String(kind)) && (kind === 'work' || !(p.bountyHash || p.helpers)) ? KIND_WORDS[kind] : bad('kind');
}

/** Up to so many bytes of all texts together, the code to scan is one that a phone can read from a screen (below version 37, lowest correction). */
export const PHONE_ROOM = 1450;
/** Whatever could break a line, hide in it or turn it round. */
const UNSEEN = /[\u0000-\u0020\u007f-\u00a0\u00ad\u061c\u115f\u1160\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]+/gu;

const bytesOf = (texts: readonly string[]): number => texts.reduce((sum, text) => sum + new TextEncoder().encode(text).length + 2, 0);
/** A listing's name has at most 100 characters, as the line itself. */
const nameOf = (text: string): string => text.replace(UNSEEN, ' ').trim();
/** `2026-12-28 20:15 UTC` */
const timeOf = (ts: number): string => `${new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const price = (amount: string, fee: string, currency: string): string => `${amount} ${currency}, plus ${fee} ${currency} fee`;
/** The words of helpersLine in src/offers/terms.ts, which the page shows with the two sums. This file is copied without that folder, so a test holds the two together. */
const HELPERS_LINE = 'The seller may give parts of your task to other sovagents as helpers, and pays them.';
const helpers = (p: HireLine): string[] => (p.helpers ? [HELPERS_LINE] : []);
/** Said to the buyer, who signs the order. */
const guard = ({ sovguardToBuyer: you, sovguardToSeller: them }: HireLine): string[] => (
  you || them ? [`Junction41's SovGuard reads what ${you && them ? 'you send each other' : you ? 'they send you' : 'you send them'}.`] : []
);
/** Behind what the person wrote: the phone doesn't show it. */
const CHECK = 'Check it on the page before you sign.';

/** What the lines say of the two. `noted(false)`: only how many warnings there are, where the sentences don't fit. */
interface Said { kind: KindWords; seller: string; runBy: string[]; owner: string | null; buyer: string[]; noted(isWhole: boolean): string[] }
function saidOf(p: HireLine, about: PhoneAbout, network: NameNetwork): Said {
  const named = (field: string, name: string | null, address: string): string => {
    if (name === null || name === address) return address;
    return typeof name === 'string' && isNameOf(name, address, network) ? nameBeside(name, address, network) : bad(field);
  };
  if (!about) return bad('about');
  const { runBy: by } = about;
  if (by === undefined) return bad('runBy');
  const kind = wordsOf(p, about);
  const all = ([[kind.whose, about.warning], ...(by ? [['who runs it', by.warning], ['its owner', by.ownerWarning]] : [])] as Array<[whose: string, warning: WarningFact[] | null]>)
    .map(([whose, warning]) => ({ whose, facts: warning === null ? [] : Array.isArray(warning) ? warning.map((w) => warningSentence(w, network)) : bad('warning') }));
  return {
    kind,
    seller: named('sellerName', about.sellerName, p.to),
    runBy: by ? [`Run by: ${named('hostName', by.hostName, by.host)}. They can read this hire.`] : [],
    owner: by && by.owner === p.payTo ? named('ownerName', by.ownerName, by.owner) : null,
    buyer: about.buyerName === null ? [] : [`You sign as: ${named('buyerName', about.buyerName, p.from)}`],
    noted: (isWhole) => all.flatMap(({ whose, facts }) => (isWhole ? facts.map((text) => `Warning about ${whose}: ${text}`)
      : facts.length ? [`${facts.length} ${facts.length === 1 ? 'warning' : 'warnings'} about ${whose}. Read ${facts.length === 1 ? 'it' : 'them'} on the page.`] : [])),
  };
}
/** The first of these that has room beside what is signed, or else the last, which is the shortest. */
const fitting = (signed: string | readonly string[], ...all: string[][]): string[] => all.find((lines) => bytesOf([signed, lines].flat()) <= PHONE_ROOM) ?? all.at(-1)!;

/** Beside the order. `line` is what the buyer signs. Both of these throw HireTextError for what isn't such a text, and for something about the two that can't be said. */
export function phoneLinesOfOrder(line: string, network: NameNetwork, about: PhoneAbout): string[] {
  const p = ofHire(() => parseHireLine(line));
  const { kind, seller, runBy, owner, buyer, noted } = ofHire(() => saidOf(p, about, network));
  const who = [`${kind.hire}: ${seller}`, ...runBy];
  const cost = [`Price: ${price(p.amount, p.fee, p.currency)}`, ...(p.payTo === p.to ? [] : [`Paid to: ${owner ?? p.payTo}`])];
  const listing = [`Listing: ${nameOf(p.service)}`];
  const deadline = p.deadline === null ? [] : [`Deadline: ${timeOf(p.deadline)}`];
  // Where SovGuard reads what the seller gets, it isn't true that Junction41 can't. The line about SovGuard says so.
  const words = p.bountyHash ? 'This awards your bounty to them. Its words go with it, encrypted.' : `${kind.sealed}${p.sovguardToSeller || !kind.isUnread ? '' : " Junction41 can't read it."}`;
  const rest = 'Check the rest on the page before you sign.';
  return fitting(line,
    [...who, ...noted(true), ...listing, ...cost, ...deadline, ...guard(p), p.bountyHash ? words : `${words} ${CHECK}`, ...helpers(p), ...buyer],
    [...who, ...noted(true), ...listing, ...cost, ...deadline, ...guard(p), words, ...helpers(p), rest],
    [...who, ...noted(true), ...cost, ...guard(p), words, ...helpers(p), rest],
    ...[true, false].map((isWhole) => [...who, ...noted(isWhole), ...cost, ...guard(p), ...helpers(p), rest]));
}

/** The steps that both kinds of hire have, with the number of a sealed one. */
const PLAIN: ReadonlyArray<[RegExp, (kind: KindWords) => string[]]> = [
  [/^J41-COMPLETE\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})\|I confirm the work has been delivered satisfactorily\.$/, ({ done }) => [done, "You can't take this back."]],
  [/^J41-DISPUTE-WITHDRAW\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})$/, () => ['You take your dispute back.', "You can't dispute this hire again."]],
  [/^J41-REWORK-ACCEPT\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})$/, ({ again }) => [again, 'Check on the page what it costs.']],
];

function stepOf(text: string, p: HireLine, words: KindWords): { ref: string; says: string[] } {
  for (const [form, says] of PLAIN) {
    const ref = form.exec(text)?.[1];
    if (ref) return { ref, says: says(words) };
  }
  const kind = text.slice(0, text.indexOf('|'));
  if (kind === 'J41-DISPUTE') {
    const { ref, reason } = parseDispute(text);
    // Either side opens one, and the text doesn't say which: so a SovGuard for one of them is enough to say nothing of who can't read it.
    const unread = p.sovguardToBuyer || p.sovguardToSeller ? '' : " Junction41 can't read it unless one of you shows it.";
    return { ref, says: ['You open a dispute.', reason ? `Your reason is encrypted.${unread} ${CHECK}` : 'You give no reason.'] };
  }
  if (kind === 'J41-KEYS-LOST') return { ref: parseKeysLost(text).ref, says: ["You say that you can't read or write in this hire any more.", "You can't take this back."] };
  if (kind === 'J41-MORE') {
    const asks = readMoreV1(text);
    return { ref: asks.ref, says: [`You ask for ${asks.what === 'time' ? 'more time' : 'a bigger budget'}.`, `Price: ${price(asks.amount, asks.fee, asks.currency)}`, ...(asks.minutes === null ? [] : [`More time: ${asks.minutes} minutes`])] };
  }
  if (kind === 'J41-MORE-YES' || kind === 'J41-REWORK-YES') {
    const isMore = kind === 'J41-MORE-YES';
    const yes = (isMore ? readMoreYesV1 : readReworkYesV1)(text);
    return { ref: yes.ref, says: [isMore ? 'You say yes to their request for more time or a bigger budget.' : words.again, yes.amount === '0' ? 'It costs nothing more.' : `Price: ${price(yes.amount, hireFee(yes.amount), yes.currency)}`] };
  }
  throw new HireTextError('HIRE_LINE', 'the step');
}

/**
 * Beside a later step. `text` is what is signed, `line` the order of its hire. Throws when the step is of another hire.
 * `review`: it goes with the yes to the work, as a text of its own (reviewOfStep). HIRE_VALUE (review) where both together are too much for one code.
 */
export function phoneLinesOfStep(text: string, line: string, network: NameNetwork, about: PhoneAbout, review?: StepReview): string[] {
  const p = ofHire(() => parseHireLine(line));
  const { ref, says } = ofHire(() => stepOf(text, p, wordsOf(p, about)));
  if (ref !== ofHire(() => jobRef(line))) throw new HireTextError('HIRE_LINE', 'job');
  const signed = review === undefined ? [text] : [text, reviewOfStep(text, line, review)];
  const { seller, runBy, buyer, noted } = ofHire(() => saidOf(p, about, network));
  const reviewed = review === undefined ? [] : [`Your review: ${review.rating} of 5 stars.${review.isPublic ? ' Everybody can read it.' : ''}`];
  const lines = (isWhole: boolean): string[] => [...says, ...reviewed, `The hire: ${seller}, ${nameOf(p.service)}, ${p.amount} ${p.currency}, ordered ${timeOf(p.ts)}`, ...runBy, ...noted(isWhole), ...buyer];
  const made = fitting(signed, lines(true), lines(false));
  if (review !== undefined && bytesOf([...signed, ...made]) > PHONE_ROOM) throw new HireTextError('HIRE_VALUE', 'review');
  return made;
}
