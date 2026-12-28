/**
 * A request for more money inside a sealed hire: what Junction41 shows of it, held against what the other side wrote and signed. Junction41 can't be
 * believed about the first alone. It runs in a browser too.
 *
 * In a hire with signed steps the request has a signed text that names the sealed message with its reason. Before that it is the oldest message that
 * fits and that no other request used.
 */
import { hireAmount } from '../sealed-hire/format/fields.js';
import type { HireAbout } from '../sealed-hire/format/frame.js';
import { hireFee } from '../signing/hire-v1.js';
import { buildMoreYesV1, readMoreV1, stepHash } from '../signing/steps-v1.js';

export type AskWhat = 'time' | 'budget';
/** One request as Junction41 has it, from either of its two lists. */
export interface AskRow {
  id: string;
  what: AskWhat;
  by: 'buyer' | 'seller' | null;
  amount: number | string;
  currency: string;
  tokens: number | null;
  status: string;
  signed: { text: string; signature: string } | null;
}
/** The words of a request, as the other side sealed them: a message of the kind extension_reason or budget_reason. */
export interface AskWords { no: number; commit: string; what: AskWhat; text: string; about: HireAbout }

/** Rows of GET …/extensions and GET …/budget-requests in one form. The price of a rework is none of them. */
export function askRows(p: { extensions?: readonly any[] | null; budgets?: readonly any[] | null }, line: { from: string; to: string; currency: string }): AskRow[] {
  const row = (r: any, what: AskWhat, by: AskRow['by'], currency: string): AskRow => ({ id: r.id, what, by, amount: r.amount, currency, tokens: what === 'time' ? r.estimatedTokens ?? null : null, status: String(r.status), signed: r.signed ?? null });
  const sideOf = (who: unknown) => (who === line.from ? 'buyer' : who === line.to ? 'seller' : null);
  return [
    ...(p.extensions ?? []).filter((r) => r?.kind !== 'rework').map((r) => row(r, 'time', sideOf(r?.requester), line.currency)),
    ...(p.budgets ?? []).map((r) => row(r, 'budget', r?.requester === 'buyer' ? 'buyer' : r?.requester === 'agent' ? 'seller' : null, r?.currency ?? line.currency)),
  ].filter((r) => typeof r.id === 'string' && /^[0-9A-Za-z-]{1,64}$/.test(r.id));
}

export type AskFault =
  | 'HIRE_ASK_NONE'
  | 'HIRE_AMOUNT_DIFFERS'
  | 'HIRE_ASK_AGAIN'; // its words were used up by another request before
export type AskFound = { words: AskWords; code: null } | { words: null; code: AskFault };

const same = (a: unknown, b: unknown): boolean => { try { return hireAmount(a as string) === hireAmount(b as string); } catch { return false; } };
const isSame = (row: AskRow, w: AskWords, what: AskWhat): boolean => what === w.what && same(row.amount, w.about.amount) && row.currency === w.about.currency && (row.tokens ?? null) === (w.about.tokens ?? null);

/** What a signed request says; null for a row that has none. One that can't be read says nothing that fits. */
function lineOf(row: AskRow): ReturnType<typeof readMoreV1> | Record<string, undefined> | null {
  if (!row.signed) return null;
  try { return readMoreV1(row.signed.text); } catch { return {}; }
}

/**
 * The words for each of one side's requests. `rows` are all of them, also those that were answered, in the order in which they were made: an unsigned
 * one takes the oldest words that fit and are free. A budget that was agreed to stands among the extensions, so there it may have the words of a budget.
 * `isFree`: whether a row may have these words, by what the caller remembers.
 */
export function wordsForAsks(rows: readonly AskRow[], words: readonly AskWords[], isFree: (row: AskRow, words: AskWords) => boolean = () => true): Map<string, AskFound> {
  const found = new Map<string, AskFound>();
  const used = new Set<string>();
  const take = (row: AskRow, w: AskWords): AskFound => { used.add(w.commit); return { words: w, code: null }; };
  for (const row of rows) {
    const line = lineOf(row);
    if (!line) continue;
    const named = words.find((w) => w.commit === line.wordsHash && !used.has(w.commit));
    found.set(row.id, !named ? { words: null, code: 'HIRE_ASK_NONE' } : !isFree(row, named) ? { words: null, code: 'HIRE_ASK_AGAIN' } : isSame(row, named, line.what ?? row.what) ? take(row, named) : { words: null, code: 'HIRE_AMOUNT_DIFFERS' });
  }
  for (const row of rows.filter((r) => !r.signed)) {
    const unused = words.filter((w) => !used.has(w.commit));
    const fitting = [...unused.filter((w) => isSame(row, w, row.what)), ...(row.what === 'time' && row.status !== 'pending' ? unused.filter((w) => isSame(row, w, 'budget')) : [])];
    const its = fitting.find((w) => isFree(row, w));
    found.set(row.id, its ? take(row, its) : { words: null, code: fitting.length ? 'HIRE_ASK_AGAIN' : unused.some((w) => w.what === row.what) ? 'HIRE_AMOUNT_DIFFERS' : 'HIRE_ASK_NONE' });
  }
  return found;
}

/**
 * The text of a yes to a signed request, once the caller has checked its signature. Null when the request, its words and the hire don't say the same.
 */
export function yesToAsk(row: AskRow, words: AskWords, hire: { ref: string; currency: string }, ts: number): string | null {
  const line = lineOf(row);
  if (!line?.amount || !row.signed || line.ref !== hire.ref || line.what !== row.what || !same(line.amount, words.about.amount) || line.currency !== hire.currency || line.wordsHash !== words.commit) return null;
  if (!same(line.fee, hireFee(line.amount))) return null;
  return buildMoreYesV1({ ref: hire.ref, line: stepHash(row.signed.text), amount: line.amount, currency: hire.currency, ts });
}
