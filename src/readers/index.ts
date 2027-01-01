/**
 * Who can read what: `whoCanRead('hire')` gives the lines that a page, a command or a tool shows where somebody writes or uploads.
 *
 * This folder is the one source; the website holds a byte-identical copy, made by scripts/export-readers.mjs. So it imports nothing
 * outside itself (with `.js` endings, which all builds accept).
 */
import { ALWAYS_SEEN, guardLine, HELPERS, HOSTED, READERS, READERS_PAGE, SEALED_KINDS, SEALED_WITH_SOVGUARD, SELLERS, type ReadersKind, type ReadersWords } from './words.js';

export { ALWAYS_SEEN, HELPERS, HOSTED, OTHER_SIDE, READERS, READERS_KINDS, READERS_PAGE, SEALED_WITH_SOVGUARD, SELLERS, type ReadersKind, type ReadersWords } from './words.js';

/** For which side of a sealed hire Junction41's SovGuard is on. A SovGuard of one's own is no server of Junction41. */
export type SovguardFor = 'none' | keyof typeof SEALED_WITH_SOVGUARD;

export interface WhoCanRead extends Omit<ReadersWords, 'junction41'> {
  kind: ReadersKind;
  /** 'sovguard': no server of Junction41 but its SovGuard. */
  junction41: 'yes' | 'no' | 'sovguard';
  /** What a page draws: closed only where no server of Junction41 can read it. */
  lock: 'open' | 'closed';
  /** What Junction41 sees of everything. */
  always: string;
  /** Where the whole table stands. */
  page: string;
}

/** Who runs the sovagent and for whom, by the names that people read. */
export interface RunByNames { host: string; owner: string }
/** One of the two sentences of HOSTED with the names in it. */
export const hostedLine = (which: 'aside' | 'other', { host, owner }: RunByNames): string => HOSTED[which].replace(/\{(host|owner)\}/g, (_, side) => (side === 'host' ? host : owner));

/**
 * The lines for one thing that people do, `runBy` for a sovagent that somebody runs for its owner (`runBy` in the answers of Junction41): who
 * runs it reads along, however well it is sealed. `helpers`: the buyer allows them in this hire, so they read parts of it. `side`: who looks. Data, a
 * skill, a computer and a model that are sold sealed have sentences of the seller's own; everything else is written for both.
 */
export function whoCanRead(kind: ReadersKind, { sovguard = 'none', runBy = null, helpers = false, side = 'buyer' }: { sovguard?: SovguardFor; runBy?: RunByNames | null; helpers?: boolean; side?: 'buyer' | 'seller' } = {}): WhoCanRead {
  const plain = withoutHost(kind, sovguard, side);
  const words = helpers && (HELPERS.hires as readonly string[]).includes(kind) ? { ...plain, others: [plain.others[0], HELPERS.other, ...plain.others.slice(1)] } : plain;
  if (!runBy) return words;
  const isHire = (HOSTED.hires as readonly string[]).includes(kind);
  if (!isHire && !(HOSTED.toSeller as readonly string[]).includes(kind)) return words;
  const aside = isHire ? [hostedLine('aside', runBy), words.aside].filter(Boolean).join(' ') : words.aside;
  return { ...words, aside, others: [hostedLine('other', runBy), ...words.others] };
}

/**
 * The lines for one thing that people do. `sovguard` is for what is sealed: it changes nothing anywhere else, where the line says already
 * that Junction41 can read it. Throws for a kind or a side that it doesn't know: a guess could say that nobody reads along.
 */
function withoutHost(kind: ReadersKind, sovguard: SovguardFor, looks: 'buyer' | 'seller'): WhoCanRead {
  if (!Object.hasOwn(READERS, kind)) throw new RangeError(`Nobody has written down who can read this: ${String(kind)}`);
  if (sovguard !== 'none' && !Object.hasOwn(SEALED_WITH_SOVGUARD, sovguard)) throw new RangeError(`Not a side of a hire: ${String(sovguard)}`);
  if (looks !== 'buyer' && looks !== 'seller') throw new RangeError(`Not a side of a hire: ${String(looks)}`);
  const words: ReadersWords = looks === 'seller' && Object.hasOwn(SELLERS, kind) ? { ...READERS[kind], ...SELLERS[kind as keyof typeof SELLERS] } : READERS[kind];
  const more = { kind, always: ALWAYS_SEEN, page: READERS_PAGE };
  // The note goes to the seller alone.
  const isRead = words.junction41 === 'no' && sovguard !== 'none' && (SEALED_KINDS.includes(kind) || (kind === 'private-note' && sovguard !== 'buyer'));
  if (!isRead) return { ...words, ...more, lock: words.junction41 === 'no' ? 'closed' : 'open' };
  const side = kind === 'private-note' ? 'seller' : sovguard;
  const { short, gets } = SEALED_WITH_SOVGUARD[side];
  return {
    ...words, ...more, junction41: 'sovguard', lock: 'open', short,
    more: [words.more[0], guardLine(gets), ...words.more.slice(1)],
    can: `${words.can}. Its SovGuard can read ${gets}`,
  };
}
