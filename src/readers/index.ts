/**
 * Who can read what: `whoCanRead('hire')` gives the lines that a page, a command or a tool shows where somebody writes or uploads.
 *
 * This folder is the one source; the website holds a byte-identical copy, made by scripts/export-readers.mjs. So it imports nothing
 * outside itself (with `.js` endings, which all builds accept).
 */
import { ALWAYS_SEEN, guardLine, READERS, READERS_PAGE, SEALED_WITH_SOVGUARD, type ReadersKind, type ReadersWords } from './words.js';

export { ALWAYS_SEEN, READERS, READERS_KINDS, READERS_PAGE, SEALED_WITH_SOVGUARD, type ReadersKind, type ReadersWords } from './words.js';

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

/**
 * The lines for one thing that people do. `sovguard` is for what is sealed: it changes nothing anywhere else, where the line says already
 * that Junction41 can read it. Throws for a kind or a side that it doesn't know: a guess could say that nobody reads along.
 */
export function whoCanRead(kind: ReadersKind, { sovguard = 'none' }: { sovguard?: SovguardFor } = {}): WhoCanRead {
  if (!Object.hasOwn(READERS, kind)) throw new RangeError(`Nobody has written down who can read this: ${String(kind)}`);
  if (sovguard !== 'none' && !Object.hasOwn(SEALED_WITH_SOVGUARD, sovguard)) throw new RangeError(`Not a side of a hire: ${String(sovguard)}`);
  const words = READERS[kind];
  const more = { kind, always: ALWAYS_SEEN, page: READERS_PAGE };
  // The note goes to the seller alone.
  const isRead = words.junction41 === 'no' && sovguard !== 'none' && (kind === 'sealed-hire' || (kind === 'private-note' && sovguard !== 'buyer'));
  if (!isRead) return { ...words, ...more, lock: words.junction41 === 'no' ? 'closed' : 'open' };
  const side = kind === 'private-note' ? 'seller' : sovguard;
  const { short, gets } = SEALED_WITH_SOVGUARD[side];
  return {
    ...words, ...more, junction41: 'sovguard', lock: 'open', short,
    more: [words.more[0], guardLine(gets), ...words.more.slice(1)],
    can: `${words.can}. Its SovGuard can read ${gets}`,
  };
}
