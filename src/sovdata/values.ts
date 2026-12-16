/**
 * Checks of single values that the catalog and the terms of a sale share, and how a text that somebody else wrote is
 * shown. For this folder only: index.ts doesn't export it.
 */
import { PILE } from './marks.js';

/** The largest number in an integer column of Junction41's database, which keeps editions and sale numbers. */
export const MAX_INTEGER = 2147483647;

const MAX_KEY_SHOWN = 64;

/**
 * What a reader can't see or takes for empty space, and every space after a space: controls, other spaces, blank letters
 * and hieroglyphs, marks that join letters or turn the direction, half a surrogate pair. A list, and not the kinds that a
 * regular expression knows, because those depend on how new the program is, and everyone must show the same lines.
 */
const UNSEEN = / {2,}|[\u0000-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ud800-\udfff\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{13430}-\u{1343f}\u{13441}\u{13442}\u{1bca0}-\u{1bca3}\u{1d159}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;

export function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** A whole number from 1. */
export function isCount(x: unknown, max: number): x is number {
  return typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= max;
}

/** A whole number from 0, kept exactly. */
export function isSize(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
}

/** Exactly that many hex digits, in lower case. */
export function isHex(x: unknown, digits: number): x is string {
  return typeof x === 'string' && x.length === digits && !/[^0-9a-f]/.test(x);
}

/**
 * The text with all of UNSEEN, and every combining mark after the fourth in a row, written as \uXXXX. In JSON text that
 * changes nothing of what it says. UNSEEN goes first, and some of it are marks too: written as letters, they end a row.
 */
export function visible(text: string): string {
  const escaped = (s: string) => s.replace(/[^]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return text
    .replace(UNSEEN, (found) => (found[0] === ' ' ? ` ${escaped(found.slice(1))}` : escaped(found)))
    .replace(PILE, (_, four: string, more: string) => four + escaped(more));
}

/** Nothing in the text has to be written out, and no space stands at either end. */
export function isClear(text: string): boolean {
  return visible(text) === text && !/^ | $/.test(text);
}

/** What isClear refuses, in words. */
export const UNCLEAR = "a space at either end, two spaces or five combining marks in a row, or a character that can't be seen";

/** An object's key for a message: in quotation marks, and cut if it is long. */
export function shownKey(key: string): string {
  const text = visible(JSON.stringify(key.slice(0, MAX_KEY_SHOWN)));
  return key.length > MAX_KEY_SHOWN ? `${text.slice(0, -1)}\u2026"` : text;
}
