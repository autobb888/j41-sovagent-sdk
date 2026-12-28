/**
 * What the poster of a bounty signs, from its new form on:
 *
 *   J41-BOUNTY|v:1|From:|Nonce:|Title:|Words:|Amt:|Winners:|End:|Ts:        signed by the poster's VerusID
 *
 * It says who posts it, what each winner is paid, how many there can be and until when somebody can apply. The title and the words are public
 * and go beside it; `Title:` and `Words:` name them as an order names its words, with `Nonce` as the key.
 *
 * The award has no text of its own: each winner is hired with an order (`J41-JOB|v:4`, or `J41-HIRE|v:1`, which Junction41 can read), and its
 * `Bounty:` is the hash of this line.
 *
 * The backend and the website hold byte-identical copies, made by scripts/export-hire-texts.mjs, so the rules of hire-v1.ts hold here too.
 */
import { hashOf, utf8 } from '../sealed-hire/format/bytes.js';
import { address, bad, halves, hash, joined, ownMoney, readBack, time, values } from '../sealed-hire/format/fields.js';
import { ofHire, wordsHash } from './hire-v1.js';

/** Each winner gets an order of their own, and all of them go in one request. */
export const MOST_WINNERS = 100;

export interface BountyV1Facts {
  /** The poster's i-address, never a name. */
  from: string;
  /** 32 random bytes as hex, once for each bounty. */
  nonce: string;
  /** wordsHash(nonce, the title) and wordsHash(nonce, the description). */
  titleHash: string;
  wordsHash: string;
  /** What each winner is paid, with at most 8 decimals. Junction41's fee comes on top, as in every hire. */
  amount: number | string;
  /** The coin of the chain, by its name. */
  currency: string;
  /** How many can win: 1 to MOST_WINNERS. */
  winners: number;
  /** Until when somebody can apply, as unix time in seconds, or null for no end. */
  endsAt: number | null;
  /** Unix time in seconds. */
  ts: number;
}
/** A line that was read: the amount as it stands in it. */
export interface BountyV1 extends BountyV1Facts { amount: string }

const NAMES = ['From', 'Nonce', 'Title', 'Words', 'Amt', 'Winners', 'End', 'Ts'];

const paid = (text: string): string => (text.startsWith('0 ') ? bad('Amt') : text);
const count = (v: unknown): string => (Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= MOST_WINNERS ? String(v) : bad('Winners'));
const end = (p: BountyV1Facts): string => (p.endsAt === null ? '-' : typeof p.endsAt === 'number' && p.endsAt > p.ts ? time('End', p.endsAt) : bad('End'));

const build = (p: BountyV1Facts): string => joined('J41-BOUNTY', 'v:1', [
  ['From', address('From', p.from)],
  ['Nonce', hash('Nonce', p.nonce)],
  ['Title', hash('Title', p.titleHash)],
  ['Words', hash('Words', p.wordsHash)],
  ['Amt', paid(ownMoney('Amt', p.amount, p.currency))],
  ['Winners', count(p.winners)],
  ['End', end(p)],
  ['Ts', time('Ts', p.ts)],
]);

/** The line that the poster signs. */
export const buildBountyV1 = (p: BountyV1Facts): string => ofHire(() => build(p));

/** Whether a text is a bounty's line with a version. The text of before has none. */
export const isBountyV1 = (text: unknown): text is string => typeof text === 'string' && /^J41-BOUNTY\|v:\d+\|/.test(text);

/** What a line says. Throws HireTextError: HIRE_LINE with the field, or HIRE_LINE_VERSION. Who signed it is checked apart. */
export function readBountyV1(text: string): BountyV1 {
  return ofHire(() => {
    const v = values(text, 'J41-BOUNTY', 'v:1', NAMES);
    const [amount, currency] = halves(v[4]);
    return readBack(text, { from: v[0], nonce: v[1], titleHash: v[2], wordsHash: v[3], amount, currency, winners: Number(v[5]), endsAt: v[6] === '-' ? null : Number(v[6]), ts: Number(v[7]) }, build, NAMES);
  });
}

/** What names a bounty in the orders of its winners: SHA-256 of the whole line. */
export function bountyHash(line: string): string {
  readBountyV1(line);
  return hashOf(utf8(line));
}

/** Are this title and these words, letter for letter, the ones that the line names? */
export const isTextOfBounty = (line: Pick<BountyV1, 'nonce' | 'titleHash' | 'wordsHash'>, title: string, words: string): boolean =>
  wordsHash(line.nonce, title) === line.titleHash && wordsHash(line.nonce, words) === line.wordsHash;

/**
 * Which field of an award's order isn't as the line of its bounty says, or null. For the readable order and the sealed one (`v:4`). Whether the one
 * who is hired applied for it, and with this listing, is asked beside it, and the words with isTextOfBounty.
 */
export function awardDiffers(order: { from: string; amount: string; currency: string; bountyHash?: string | null }, bounty: string): 'Bounty' | 'From' | 'Amt' | null {
  const line = readBountyV1(bounty);
  if (order.bountyHash !== bountyHash(bounty)) return 'Bounty';
  if (order.from !== line.from) return 'From';
  return order.amount === line.amount && order.currency === line.currency ? null : 'Amt';
}

/** What a winner is hired for: the words that the order of each winner names. */
export const bountyWords = (title: string, words: string): string => `[Bounty] ${title}\n\n${words}`;
