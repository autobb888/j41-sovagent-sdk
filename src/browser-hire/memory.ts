/**
 * What a buyer's browser remembers of a hire besides its messages, in the notes that the hire has there anyway (FrameStore). Junction41 is asked for all
 * of a hire again and again, and could say something else the second time. So what came first is written down, and so is each request that was agreed to
 * or paid, before the yes or the address is given out: two tabs, a reload or a list with a copy in it don't make a second one.
 */
import type { AskRow, AskWords } from '../hires/asks.js';
import { SealedHireError } from '../sealed-hire/format/errors.js';
import { isHash } from '../sealed-hire/format/bytes.js';
import { readFrameNotes, type FrameStore } from '../sealed-hire/frames.js';
import { BuyerHireError } from './errors.js';

export interface Remembered {
  /** The id of the hire at Junction41. */
  job: string | null;
  /** The hash of the seller's answer. */
  accept: string | null;
  /** The deliveries that were sent back, by the hash of their message. */
  back: string[];
  /** Of each request for more, by the `commit` of its words: the row that was agreed to. */
  said: Record<string, string>;
  /** And the row whose price was given out to be paid. For a rework it is the hash of the seller's answer that names the price. */
  paid: Record<string, string>;
}

const NOTHING: Remembered = { job: null, accept: null, back: [], said: {}, paid: {} };
const isRows = (o: unknown): boolean => typeof o === 'object' && o !== null && !Array.isArray(o) && Object.entries(o).every(([key, row]) => isHash(key) && typeof row === 'string');

function read(saved: unknown): Remembered {
  if (saved === undefined) return NOTHING;
  const { job, accept, back, said, paid } = (saved ?? {}) as Remembered;
  const isFine = (job === null || typeof job === 'string') && (accept === null || isHash(accept)) && Array.isArray(back) && back.every(isHash) && isRows(said) && isRows(paid);
  if (!isFine) throw new SealedHireError('HIRE_FRAME_NOTES');
  return { job, accept, back, said, paid };
}

export class HireMemory {
  readonly #store: FrameStore;
  readonly #ref: string;
  #now = NOTHING;

  constructor(store: FrameStore, ref: string) {
    this.#store = store;
    this.#ref = ref;
  }

  /** As it was read last. Another tab may have added something since: what counts is what `change` gets. */
  get now(): Remembered { return this.#now; }

  /** `change` gets what is remembered at this moment, and gives what is new in it, or null. If it throws, nothing is written. */
  async change(change: (now: Remembered) => Partial<Remembered> | null = () => null): Promise<void> {
    this.#now = await this.#store.update((saved) => {
      const state = readFrameNotes(saved, this.#ref, 'buyer');
      const now = read(state.buyer);
      const more = change(now);
      const next = { ...now, ...more };
      return { state: more ? { ...state, buyer: next } : saved as typeof state ?? state, result: next };
    });
  }
}

/**
 * May this row have these words: were they never agreed to or paid under another one? A budget that was agreed to goes on as an extension, a row of its
 * own, so then only the payment counts.
 */
export function isFree({ said, paid }: Remembered, row: Pick<AskRow, 'id' | 'what'>, words: Pick<AskWords, 'commit' | 'what'>): boolean {
  const isMoved = row.what === 'time' && words.what === 'budget';
  return [isMoved ? undefined : said[words.commit], paid[words.commit]].every((id) => id === undefined || id === row.id);
}

/** Writes this row down under these words, or throws where they are another row's. */
export const keepRow = (memory: HireMemory, list: 'said' | 'paid', row: Pick<AskRow, 'id' | 'what'>, words: Pick<AskWords, 'commit' | 'what'>): Promise<void> => memory.change((now) => {
  if (!isFree(now, row, words)) throw new BuyerHireError('HIRE_ASK_AGAIN');
  return now[list][words.commit] === row.id ? null : { [list]: { ...now[list], [words.commit]: row.id } };
});
