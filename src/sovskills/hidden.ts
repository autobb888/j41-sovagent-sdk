/**
 * Characters that a person doesn't see and an AI program reads all the same: controls, spaces without width, letters that are
 * blank, marks that turn the direction, choose a form or join letters, tags.
 *
 * A list, and not the kinds that a regular expression knows, because those depend on how new the program is, and every program
 * must give the same answer.
 */
const HIDDEN = '\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0'
  + '\\ufff0-\\ufffb\\ufffe\\uffff\\u{13430}-\\u{1343f}\\u{13441}\\u{13442}\\u{1bca0}-\\u{1bca3}\\u{1d159}\\u{1d173}-\\u{1d17a}\\u{e0000}-\\u{e0fff}';
/** Blanks of other widths. A person sees them in a text, and can't tell them from a space in a name. */
const BLANKS = '\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u2800\\u3000';

/** What stands in a name and can't be seen, a tab and a line end as well. */
const IN_NAME = new RegExp(`[\\t\\n\\r${HIDDEN}${BLANKS}]`, 'gu');
/** Also the way back to the start of a line, but for the line end of Windows. */
const IN_TEXT = new RegExp(`[${HIDDEN}]|\\r(?!\\n)`, 'gu');

const MAX_SHOWN = 250;

export function isClearName(name: string): boolean {
  return name.search(IN_NAME) === -1;
}

/** A name that somebody else wrote, for a message: what can't be seen is written as \uXXXX, and a long one is cut. */
export function shownName(name: string): string {
  const cut = name.length > MAX_SHOWN ? `${name.slice(0, MAX_SHOWN)}\u2026` : name;
  return cut.replace(IN_NAME, (found) => found.replace(/[^]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`));
}

/**
 * Such a character may stand where writing needs it: a mark for the order of bytes at the very start, one mark that makes a sign an
 * emoji, and one joiner between emoji or between letters that are not Latin, Greek or Cyrillic.
 */
function isNeeded(text: string, at: number, char: string): boolean {
  if (char === '\ufeff') return at === 0;
  const before = text.codePointAt(at - (at > 1 && /[\udc00-\udfff]/.test(text[at - 1]) ? 2 : 1)) ?? 0;
  const after = text.codePointAt(at + 1) ?? 0;
  if (char === '\ufe0e' || char === '\ufe0f') return after === 0x20e3 || (before >= 0xa9 && !isHidden(before));
  if (char === '\u200c' || char === '\u200d') return (before === 0xfe0f || (before >= 0x590 && !isHidden(before))) && after >= 0x590 && !isHidden(after);
  return false;
}

function isHidden(point: number): boolean {
  return String.fromCodePoint(point).search(IN_TEXT) === 0;
}

/** The first character of a text that can't be seen and has no reason to be there: its line, and its number as U+200B. */
export function hiddenIn(text: string): { line: number; what: string } | null {
  for (const { 0: char, index } of text.matchAll(IN_TEXT)) {
    if (isNeeded(text, index, char)) continue;
    return { line: lineAt(text, index), what: `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` };
  }
  return null;
}

/** From 1 on. A line ends with a line feed. */
export function lineAt(text: string, at: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return line;
}
