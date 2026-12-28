/**
 * The lines that a phone shows beside the text of a sealed hire: beside the order, and beside each later step. The wallet signs them too, each on its own, so
 * they say only what the signed texts say. Whoever makes the request and the browser that shows it make them with this function, and the browser refuses a
 * request with any other line. Names, warnings and who runs a seller don't stand in the signed texts: the page shows them.
 *
 * The backend holds a byte-identical copy (scripts/export-hire-texts.mjs), and so does the website.
 */
import { HireTextError, hireFee, ofHire } from './hire-v1.js';
import { readMoreV1, readMoreYesV1, readReworkYesV1 } from './steps-v1.js';
import { jobRef, parseDispute, parseHireLine, parseKeysLost, type HireLine } from '../sealed-hire/format/lines.js';

/** Up to so many bytes of all texts together, the code to scan is one that a phone can read from a screen (below version 37, lowest correction). */
export const PHONE_ROOM = 1450;
/** Whatever could break a line, hide in it or turn it round. */
const UNSEEN = /[\u0000-\u0020\u007f-\u00a0\u00ad\u061c\u115f\u1160\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]+/gu;

const bytesOf = (texts: readonly string[]): number => texts.reduce((sum, text) => sum + new TextEncoder().encode(text).length + 2, 0);
/** A listing's name has at most 100 characters, as the line itself. */
const nameOf = (text: string): string => text.replace(UNSEEN, ' ').trim();
/** `2026-12-28 20:15 UTC` */
const timeOf = (ts: number): string => `${new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const price = (amount: string, fee: string, currency: string): string => `${amount} ${currency}, and ${fee} ${currency} fee`;
const guard = ({ sovguardToBuyer: you, sovguardToSeller: them }: HireLine): string[] => (
  you || them ? [`Junction41's SovGuard reads what comes in to ${you && them ? 'both of you' : you ? 'you' : 'them'}.`] : []
);
const paidTo = (p: HireLine): string[] => (p.payTo === p.to ? [] : [`Paid to: ${p.payTo}`]);

/** Beside the order. `line` is what the buyer signs. Both of these throw HireTextError for what isn't such a text. */
export function phoneLinesOfOrder(line: string): string[] {
  const p = ofHire(() => parseHireLine(line));
  const lines = [
    `You hire: ${p.to}`, `Listing: ${nameOf(p.service)}`, `Price: ${price(p.amount, p.fee, p.currency)}`, ...paidTo(p),
    ...(p.deadline === null ? [] : [`Deadline: ${timeOf(p.deadline)}`]),
    ...guard(p),
    p.bountyHash ? 'This awards your bounty to them. Its words go with it, sealed.' : 'What you wrote goes to them sealed. The page shows it.',
  ];
  return bytesOf([line, ...lines]) <= PHONE_ROOM ? lines : [lines[0], lines[2], ...paidTo(p), ...guard(p), 'The page shows the rest.'];
}

/** The steps that both kinds of hire have, with the number of a sealed one. */
const PLAIN: ReadonlyArray<[RegExp, string[]]> = [
  [/^J41-COMPLETE\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})\|I confirm the work has been delivered satisfactorily\.$/, ['You accept the work.', "You can't take this back."]],
  [/^J41-DISPUTE-WITHDRAW\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})$/, ['You take your dispute back.', "You can't dispute this hire again."]],
  [/^J41-REWORK-ACCEPT\|Job:([0-9a-f]{64})\|Ts:(?:0|[1-9]\d{0,11})$/, ['You accept that they do the work again.', 'The page shows what it costs.']],
];

function stepOf(text: string): { ref: string; says: string[] } {
  for (const [form, says] of PLAIN) {
    const ref = form.exec(text)?.[1];
    if (ref) return { ref, says };
  }
  const kind = text.slice(0, text.indexOf('|'));
  if (kind === 'J41-DISPUTE') {
    const { ref, reason } = parseDispute(text);
    return { ref, says: ['You open a dispute.', reason ? 'What you wrote goes to them sealed. The page shows it.' : 'You give no reason.'] };
  }
  if (kind === 'J41-KEYS-LOST') return { ref: parseKeysLost(text).ref, says: ["You say that you can't read or write in this hire any more.", "You can't take this back."] };
  if (kind === 'J41-MORE') {
    const p = readMoreV1(text);
    return { ref: p.ref, says: [`You ask for ${p.what === 'time' ? 'more time' : 'a bigger budget'}.`, `Price: ${price(p.amount, p.fee, p.currency)}`, ...(p.minutes === null ? [] : [`More time: ${p.minutes} minutes`])] };
  }
  if (kind === 'J41-MORE-YES' || kind === 'J41-REWORK-YES') {
    const isMore = kind === 'J41-MORE-YES';
    const p = (isMore ? readMoreYesV1 : readReworkYesV1)(text);
    return { ref: p.ref, says: [isMore ? 'You say yes to what they ask for on top.' : 'You accept that they do the work again.', p.amount === '0' ? 'It costs nothing more.' : `Price: ${price(p.amount, hireFee(p.amount), p.currency)}`] };
  }
  throw new HireTextError('HIRE_LINE', 'the step');
}

/** Beside a later step. `text` is what is signed, `line` the order of its hire. Throws when the step is of another hire. */
export function phoneLinesOfStep(text: string, line: string): string[] {
  const { ref, says } = ofHire(() => stepOf(text));
  if (ref !== ofHire(() => jobRef(line))) throw new HireTextError('HIRE_LINE', 'job');
  const { to, service, amount, currency, ts } = parseHireLine(line);
  return [...says, `The hire: ${to}, ${nameOf(service)}, ${amount} ${currency}, ordered ${timeOf(ts)}`];
}
