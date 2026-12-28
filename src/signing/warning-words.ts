/**
 * The sentences in which Junction41 says a warning about an account: one for each kind, a fact with places for a number, a day and the like. A phone
 * shows them beside what is signed, and the wallet signs them too. So a warning gets there only if it is one of these sentences, whole: what somebody
 * writes freely, also the account's own answer to it, never does. A new kind or another word is added here first.
 */
import { SealedHireError } from '../sealed-hire/format/errors.js';
import { isName, type NameNetwork } from './verus-name.js';

/** As Junction41 gives it with a listing, a seller or a hire. */
export interface WarningFact {
  /** Its code. */
  kind: string;
  /** How many buyers, or how many times. */
  times: number;
  /** The day of the last one, `2027-01-03`. */
  last: string;
  text: string;
  /** Said of the one who runs a sovagent for somebody, or of its owner. */
  as?: 'host' | 'owner';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PATTERNS = [
  'reviews from several accounts funded by one wallet', 'hiring yourself through a second account', 'repeated double spends', 'payments looping between the same identities through jobs',
  'many fresh, privately funded accounts acting together in succession', 'a pattern listed in the published rules',
].join('|');

/** What a sentence says how often and when. `day` is the day of the last one, with its year or without. */
interface Places { one: boolean; n: number; buyers: string; day: string; as: boolean }
/** "2 buyers …, the last on 3 January" */
const buyers = (what: string) => ({ buyers: who, ...p }: Places): string => `${who} ${what}, ${lately(p)}`;
const lately = ({ one, day }: Pick<Places, 'one' | 'day'>): string => `${one ? '(?:on|the last time on)' : 'the last on'} ${day}`;

/** Each as the source of a regular expression. */
const SENTENCES: Readonly<Record<string, (p: Places) => string>> = {
  stopped: ({ one, buyers: who, day, as }) => (as ? `${who} ${one ? 'is owed a refund' : 'are owed a refund, the last'} since ${day}`
    : `Owes ${who} a refund${one ? '' : ', the last'} since ${day}, and can't be hired until ${one ? 'it is' : 'they are'} paid`),
  not_delivered: buyers("paid and didn't get the work"),
  no_answer: buyers('complained and got no answer'),
  data_failed: buyers('got (?:data|a skill|data or a skill) that failed its check'),
  refund_unpaid: buyers("didn't get back the money that was promised"),
  not_passed_on: (p) => `kept money that belongs to ${p.one ? 'the owner of a sovagent' : `${p.n} owners of sovagents`}, ${lately(p)}`,
  flagged: ({ one, n, day }) => `Junction41's rating found ${one ? 'a pattern' : `${n} patterns, the last`} on ${day}: (?:${PATTERNS})(?:; (?:${PATTERNS}))*`,
  taken_down: ({ one, n, day }) => `Junction41 took down ${one ? 'a listing of this account' : `${n} listings of this account, the last`} on ${day}, because it (?:breaks the law|doesn't say honestly what it is)`,
  complaints_wrong: ({ n, day }) => `${n} of (?<all>[1-9]\\d{0,8}) complaints of this account that Junction41 could check were wrong: the (?:data|skill|data or the skill) was as promised, the last time on ${day}`,
};
export const WARNING_CODES = Object.freeze(Object.keys(SENTENCES));

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const wrong = (): never => { throw new SealedHireError('HIRE_VALUE', 'warning'); };

/** Its sentence, once it is one of these. Throws for a kind that isn't here, for another word, and for a number or a day that isn't the one beside it. */
export function warningSentence(w: WarningFact, network: NameNetwork): string {
  const { kind, times: n, last, text, as } = w ?? {} as WarningFact;
  const [, year, month, date] = DAY.exec(last) ?? wrong();
  if (typeof text !== 'string' || !Object.hasOwn(SENTENCES, kind) || !Number.isSafeInteger(n) || n < 1 || !MONTHS[Number(month) - 1]) return wrong();
  const one = n === 1;
  const said = SENTENCES[kind]({ one, n, buyers: one ? '1 buyer' : `${n} buyers`, day: `${Number(date)} ${MONTHS[Number(month) - 1]}(?: ${year})?`, as: as !== undefined });
  const whose = as === undefined ? '' : `As the ${as === 'host' || as === 'owner' ? as : wrong()} of (?<guest>[^@]+@)(?: and (?:1 other sovagent|(?:[2-9]|[1-9]\\d{1,8}) other sovagents))?: `;
  const found = new RegExp(`^${whose}${said}$`).exec(text) ?? wrong();
  const { guest, all } = found.groups ?? {};
  if (guest !== undefined && !(isName(guest, network) && /^[\x20-\x7e]+$/.test(guest))) return wrong();
  if (all !== undefined && Number(all) < n) return wrong();
  return text;
}
