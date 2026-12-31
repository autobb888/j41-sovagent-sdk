/**
 * What holds for a hire of an offer: what its seller wrote, and Junction41's rule for what they didn't. And the words for it, once,
 * so that a page, a phone, a dispatcher and an MCP server say the same.
 */
import { OFFER_KINDS, isCatalogKind, offerSays, type HelperLimits, type ModelLimits, type Offer, type OfferKind, type OfferSays } from './form.js';

/** The rules for what a seller doesn't say, as in an edition of rules/defaults.json (`terms`). */
export interface TermsDefaults {
  /** null: nothing is promised. A rule can't promise a seller's money, so it is never a number. */
  refundPercent: null;
  refundHours: number;
  complainHours: number;
  complainHoursData: number;
  rework: number;
  away: 'nothing';
  stopped: 'nothing';
  redoHours: number;
  extensionPercent: number;
  /** null: a hire can't be paused unless its listing says so. An edition from before says nothing of it here. */
  pause?: null;
}

/** `seller`: they wrote it, so it is their promise. `rule`: they said nothing, and it is Junction41's rule. */
export interface Term<T> { value: T; by: 'seller' | 'rule' }

/** A term that a kind of listing doesn't have is absent, unless its seller wrote it: nothing that they promise is left out. */
export interface Terms {
  kind: OfferKind;
  /** The seller wrote that nothing comes back, even if nothing is delivered. It is the first thing a buyer reads. */
  givesNothingBack: boolean;
  refundPercent: Term<number | null>;
  refundHours: Term<number>;
  /** `lease`: as long as the rented time runs. */
  complainHours?: Term<number | 'lease'>;
  rework?: Term<number>;
  away?: Term<'nothing' | 'time'>;
  /** Only where the offer has packs. */
  stopped?: Term<'nothing' | 'unused'>;
  /** Only for data and skills: the time for a second try. */
  redoHours?: Term<number>;
  /** Only for an offer of work or a computer. null: it can't be paused, by either side. Not here for a listing in the older form, which says it with `pauseTTL`. */
  pause?: Term<OfferSays['pause']>;
  /** Only where the seller says it: for how many tokens of work the price is. */
  tokens?: Term<number>;
  /** Only for a sovagent: what more time costs on top of its price. */
  extensionPercent?: Term<number>;
  /** Only where the seller says for how much a sovagent may hire helpers. It does so only in a hire whose buyer allows it (`Helpers:yes`). */
  helpers?: Term<HelperLimits>;
  /** Only where the seller says it: how much one buyer may use of a model. Where nothing is said, limitsLine has the words for a page. */
  limits?: Term<ModelLimits>;
  /** Only where the seller says it: whom they don't take. */
  buyerSovguard?: Term<'not-junction41'>;
  judge: Term<string | null>;
}

const term = <T>(written: T | undefined, rule: T): Term<T> => (written === undefined ? { value: rule, by: 'rule' } : { value: written, by: 'seller' });
const written = <T>(value: T | undefined): Term<T> | undefined => (value === undefined ? undefined : { value, by: 'seller' });

/** All terms of an offer. Give only the kind for a listing that says none of this in the form of an offer: then everything is Junction41's rule, and of a pause nothing is said. */
export function termsOf(offer: Offer | OfferKind, defaults: TermsDefaults): Terms {
  if (defaults.refundPercent !== null || defaults.away !== 'nothing' || defaults.stopped !== 'nothing' || (defaults.pause ?? null) !== null) throw new Error("A rule can't promise a seller's money or time.");
  const said: Partial<Offer> = typeof offer === 'string' ? {} : offer;
  const kind = typeof offer === 'string' ? offer : OFFER_KINDS.find((k) => offer[k] !== undefined)!;
  const terms = said.terms ?? {};
  const isWork = kind === 'agent' || kind === 'compute';
  const says = typeof offer === 'string' ? null : offerSays(offer);
  const all: Terms = {
    kind,
    givesNothingBack: terms.refundPercent === 0,
    refundPercent: term<number | null>(terms.refundPercent, defaults.refundPercent),
    refundHours: term(terms.refundHours, defaults.refundHours),
    // A model is paid by use and delivers nothing at the end.
    complainHours: isWork ? term<number | 'lease'>(terms.complainHours, kind === 'compute' ? 'lease' : defaults.complainHours)
      : isCatalogKind(kind) ? term<number | 'lease'>(undefined, defaults.complainHoursData) : written(terms.complainHours),
    rework: kind === 'agent' ? term(terms.rework, defaults.rework) : written(terms.rework),
    away: isWork ? term<'nothing' | 'time'>(terms.away, defaults.away) : written(terms.away),
    stopped: said.packs?.length ? term<'nothing' | 'unused'>(terms.stopped, defaults.stopped) : written(terms.stopped),
    redoHours: isCatalogKind(kind) ? term(says?.redoHours ?? undefined, defaults.redoHours) : undefined,
    pause: written(says?.pause ?? undefined) ?? (says && isWork && defaults.pause === null ? { value: null, by: 'rule' } : undefined),
    tokens: written(says?.tokens ?? undefined),
    extensionPercent: kind === 'agent' ? term(said.agent?.extensionPercent, defaults.extensionPercent) : undefined,
    helpers: written(says?.helpers ?? undefined),
    limits: written(says?.limits ?? undefined),
    buyerSovguard: written(says?.buyerSovguard ?? undefined),
    judge: term<string | null>(terms.judge, null),
  };
  return Object.fromEntries(Object.entries(all).filter(([, one]) => one !== undefined)) as unknown as Terms;
}

const time = (hours: number): string => (hours > 72 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hour${hours === 1 ? '' : 's'}`);

/** A length for people, as `1.5 hours` or `1 hour 40 minutes`: they never see `90m`. */
export function lengthWords(minutes: number): string {
  if (minutes % 30 === 0 && minutes >= 60) return time(minutes / 60);
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [...(hours ? [time(hours)] : []), `${rest} minute${rest === 1 ? '' : 's'}`].join(' ');
}

/**
 * What a buyer says yes to where helpers are allowed: beside the switch, and in the terms. A phone shows the first half of it, in the same words (HELPERS_LINE in
 * src/signing/phone-lines.ts). `coin`: the name of the chain's own coin.
 */
export const helpersLine = ({ perHire, perDay }: HelperLimits, coin = "of the chain's own coin"): string =>
  `The seller may give parts of your task to other sovagents as helpers, and pays them: at most ${perHire} ${coin} for all helpers of your hire together, and at most ${perDay} a day over all hires of this listing.`;

const LIMIT_WORDS: ReadonlyArray<[keyof ModelLimits, (n: number) => string]> = [
  ['requestsPerMinute', (n) => `${count(n, 'call')} a minute`], ['tokensPerMinute', (n) => `${count(n, 'token')} a minute`],
  ['atOnce', (n) => `${count(n, 'call')} at once`], ['tokensPerAnswer', (n) => `${count(n, 'token')} in one answer`],
];
const count = (n: number, what: string): string => `${n.toLocaleString('en-US')} ${what}${n === 1 ? '' : 's'}`;

/** What a page says about the limits of a model: those of `offerSays`, or null where the listing has none. */
export function limitsLine(limits: ModelLimits | null): string {
  const said = LIMIT_WORDS.flatMap(([name, words]) => (limits?.[name] === undefined ? [] : [words(limits[name]!)]));
  return said.length > 0 ? `Limits: ${said.join(', ')}.` : "The listing says nothing about limits: how many calls it takes isn't promised.";
}

/** Each term in words, one line each, in the order in which a buyer needs them. */
const WORDS: { [K in keyof Terms]?: (value: any, kind: OfferKind, coin?: string) => string | null } = {
  refundPercent: (n: number | null) => {
    if (n === null) return 'Money back: the seller promises none. You get what you both agree on.';
    if (n === 0) return 'No money back, even if nothing is delivered.';
    return `Money back: ${n === 100 ? 'all of it' : `at least ${n}%`} if you are right or if nothing is delivered. You are right when the seller agrees.`;
  },
  refundHours: (n: number) => `A refund is paid within ${time(n)}.`,
  complainHours: (n: number | 'lease') => (n === 'lease' ? 'You can complain as long as the rented time runs.' : `You can complain up to ${time(n)} after a delivery.`),
  redoHours: (n: number, kind: OfferKind) => `If the ${kind === 'skill' ? 'skill' : 'data'} fails its check, the seller has ${time(n)} for a second try. After that the whole price comes back.`,
  rework: (n: number) => (n === 0 ? "You can't send the work back without paying more." : `You can send the work back ${n === 1 ? 'once' : `${n} times`} without paying more.`),
  away: (word: string) => (word === 'time' ? "Time that the seller was away is added at the end. The seller does it by hand: Junction41 doesn't measure it." : "Time that the seller was away isn't added."),
  stopped: (word: string) => (word === 'unused' ? "If a pack ends halfway, the share for what you didn't use comes back." : 'If a pack ends halfway, nothing comes back.'),
  extensionPercent: (n: number) => (n === 0 ? null : `More time costs ${n}% on top.`),
  pause: (pause: OfferSays['pause'], _kind, coin = "of the chain's own coin") => pause && `The hire can be paused ${pause.times === 1 ? 'once' : `${pause.times} times`}, for up to ${lengthWords(pause.minutes)}${pause.times === 1 ? '' : ' each time'}. `
    + `Its clock stands still, and going on costs ${Number(pause.fee) === 0 ? 'nothing' : `you ${pause.fee} ${coin}`}.`,
  tokens: (n: number) => `The price is for up to ${count(n, 'token')} of work.`,
  limits: (limits: ModelLimits) => limitsLine(limits),
  buyerSovguard: () => "This seller takes no buyer whose incoming work Junction41's SovGuard reads.",
  helpers: (limits: HelperLimits, _kind, coin) => `If you allow it: ${helpersLine(limits, coin).replace(/^The/, 'the')}`,
  judge: (address: string | null) => `If you can't agree, nobody decides.${address ? ' The seller names a judge, but Junction41 has no judges yet.' : ''}`,
};

/** `short`, for a small place such as a phone: only what the seller wrote, and one line for the rest. `coin`: the name of the chain's own coin, for the terms with a sum. */
export function termsLines(terms: Terms, { short = false, coin }: { short?: boolean; coin?: string } = {}): string[] {
  const lines: string[] = [];
  for (const name of Object.keys(WORDS) as Array<keyof Terms>) {
    const one = terms[name] as Term<unknown> | undefined;
    if (!one || (short && one.by === 'rule')) continue;
    const words = WORDS[name]!(one.value, terms.kind, coin);
    if (words) lines.push(one.by === 'rule' ? `${words} (Junction41's rule)` : words);
  }
  return short ? [...lines, lines.length > 0 ? "Everything else: Junction41's rules." : "Junction41's rules."] : lines;
}
