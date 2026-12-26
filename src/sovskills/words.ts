/**
 * The limits of a skill package, why one is refused, and the words for it. scripts/make-rules.mjs writes them into
 * rules/skills.json, and holds the numbers against rules/defaults.json, so that every program says the same.
 *
 * A text has places in braces: {file}, {other}, {line}, {what}, and the name of a number in rules/defaults.json. Where a file is
 * named and the text has no place for it, it stands at the end, after a colon.
 */
import { shownName } from './hidden.js';

export const LIMITS = {
  packedBytes: 20 * 1048576,
  openBytes: 50 * 1048576,
  /** Of files, and of folders as well. */
  files: 500,
  /** For one path, in UTF-8. */
  pathBytes: 200,
} as const;

/** What the numbers are called in rules/defaults.json, and in the texts here. */
const NUMBERS: Record<string, string> = {
  'skill-packed': `${LIMITS.packedBytes / 1048576} MB`,
  'skill-open': `${LIMITS.openBytes / 1048576} MB`,
  'skill-files': `${LIMITS.files} files`,
  'skill-path': `${LIMITS.pathBytes} bytes`,
};

export type RefusalCode = keyof typeof REFUSALS;

export const REFUSALS = {
  TOO_LARGE: 'The package has more than {skill-packed}.',
  TOO_LARGE_OPEN: 'Unpacked, the package has more than {skill-open}.',
  TOO_MANY: 'The package has more than {skill-files}, or as many folders.',
  NOT_A_ZIP: "This isn't a zip, or its end is missing.",
  BROKEN: 'The zip is damaged.',
  PACKED_OTHERWISE: "The zip is made in a way that isn't opened here. Pack the folder as an ordinary zip.",
  LOCKED: '{file} is locked with a password.',
  HIDDEN_PART: 'The zip holds something that none of its files shows.',
  WRONG_SIZE: "{file} hasn't the size that the zip says.",
  EMPTY: 'The package has no file.',
  LINK: '{file} is a link or another special file.',
  OUTSIDE: '{file} leads out of the folder.',
  BAD_NAME: '{file} is a name that not every computer can keep. A path has at most {skill-path}.',
  HIDDEN_IN_NAME: "{file} has a character in its name that can't be seen.",
  SAME_NAME: '{file} and {other} are one name on some computers.',
  PROGRAM: '{file} is a built program. A package has only texts, scripts and pictures.',
  ARCHIVE: '{file} is an archive in the archive. A package has only texts, scripts and pictures.',
  NOT_TEXT: "{file} can't be read by a person. A package has only texts, scripts and pictures.",
  NOT_A_PICTURE: "{file} is called a picture and isn't one.",
  HIDDEN_IN_TEXT: "{file} has a character in line {line} that can't be seen: {what}.",
  NO_SKILL_MD: 'There is no SKILL.md at the top.',
  BAD_LIST: "The list of the files isn't in its one written form.",
  NOT_ON_LIST: "{file} isn't on the seller's list.",
  MISSING: "{file} is on the seller's list and not in the package.",
  CHANGED: "{file} isn't the file that is on the seller's list.",
} as const;

/** `file` is written so that it can be shown: what can't be seen stands there as \uXXXX, and a long name is cut. */
export interface Refusal {
  ok: false;
  why: RefusalCode;
  file: string | null;
  line?: number;
  message: string;
}

/** Fills the places of a text. A value is never searched for places again. */
export function filled(text: string, values: Record<string, string>): string {
  return text.replace(/\{([\w-]+)\}/g, (place, name) => values[name] ?? NUMBERS[name] ?? place);
}

export function refusal(why: RefusalCode, file: string | null = null, more: { other?: string; line?: number; what?: string } = {}): Refusal {
  const text: string = REFUSALS[why];
  const shown = file === null ? null : shownName(file);
  const whole = shown === null || text.includes('{file}') ? text : `${text.slice(0, -1)}: {file}.`;
  const values = { file: shown ?? '', other: shownName(more.other ?? ''), line: String(more.line), what: more.what ?? '' };
  return { ok: false, why, file: shown, ...(more.line === undefined ? {} : { line: more.line }), message: filled(whole, values) };
}

/** Thrown inside this folder alone; readPackage gives its `refusal` back. */
export class Refused extends Error {
  readonly refusal: Refusal;

  constructor(...what: Parameters<typeof refusal>) {
    const made = refusal(...what);
    super(made.message);
    this.refusal = made;
  }
}
