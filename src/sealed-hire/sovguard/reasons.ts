/**
 * Why SovGuard didn't check something, or stopped it: a code for programs, and one sentence for a person. The sentences are
 * fixed; at most a number of seconds or the name of a value is added. "Not checked" is never "safe".
 */

/** What the asking program finds out by itself. */
const FROM_PROGRAM = {
  sovguard_unknown: 'This version doesn\'t know Junction41\'s SovGuard on this network. Update the program, or use a SovGuard of your own',
  value: 'The question to SovGuard couldn\'t be made, because a value isn\'t as it has to be',
  address: 'The address of SovGuard has to start with https://, or be this machine (http://127.0.0.1). Correct it in the settings',
  no_answer: 'SovGuard doesn\'t answer. Try again later',
  too_late: 'SovGuard didn\'t answer within the time limit. Try again later, or set a longer limit',
  busy: 'SovGuard has too much to do right now. Ask again after the time that it named',
  refused: 'SovGuard didn\'t accept the form of the question. Update the program',
  version: 'SovGuard and this program are of versions that don\'t fit together. Update the program',
  pieces_lost: 'SovGuard no longer had the first part of the file when the rest came. Ask again from the start',
  // Its keys
  keys_form: 'The list of SovGuard\'s keys isn\'t in the form that it has to be, so nothing was sent to it',
  keys_unknown: 'SovGuard names a key that this program doesn\'t know, so nothing was sent to it. Update the program; if it stays so, somebody may be answering in SovGuard\'s place',
  keys_signature: 'SovGuard\'s keys aren\'t signed as they have to be, so nothing was sent to it. Somebody may be answering in its place',
  keys_over: 'SovGuard\'s keys aren\'t in force at this time, so nothing was sent to it. Look whether this machine\'s clock is right, then try again later',
  keys_old: 'SovGuard\'s keys are older than ones that were seen before, so nothing was sent to it. Somebody may be serving old ones',
  keys_gone: 'SovGuard no longer has the key that the question was sealed for. Try again',
  seen_keys: 'The note of which of SovGuard\'s keys were seen can\'t be read or written. Look at the folder where it is kept',
  // The chain
  chain_missing: 'SovGuard\'s identity has to be looked up in two places, and one of them is missing or doesn\'t answer. Look at the chain settings',
  chain_differs: 'The two places where SovGuard\'s identity is looked up say different things, so nothing was sent to it. Try again later; if it stays so, one of them is wrong',
  identity_revoked: 'SovGuard\'s identity was revoked, so its keys don\'t count any more. Update the program',
  // The answer
  answer_form: 'The answer can\'t be opened or read, so it isn\'t SovGuard\'s answer to this question',
  answer_signature: 'The answer isn\'t signed by SovGuard, so it doesn\'t count',
  answer_other: 'The answer is for another question or another message, so it doesn\'t count',
  answer_early: 'SovGuard passed a file before it had all of it, so the answer doesn\'t count',
  clock: 'The time in the answer is more than 15 minutes off. Look whether this machine\'s clock is right',
  // Files
  file_too_large: 'SovGuard checks files of up to 25 MB, and this one is larger',
  file_changed: 'The sealed file isn\'t the one that the list of files names. Load it again',
  program: 'Something went wrong in this program while it asked SovGuard',
} as const;

/** What SovGuard says, signed. It may say others; an unknown code changes nothing about the result. */
const FROM_SOVGUARD = {
  checked: 'SovGuard read all of it and found nothing',
  attack: 'SovGuard found an attempt to give orders to the program that reads this',
  canary: 'SovGuard found one of your own marked words in it, so a secret text got out',
  harmful: 'SovGuard found something in it that does harm',
  not_opened: 'SovGuard couldn\'t open it with the key that it was given',
  kind_not_supported: 'SovGuard can\'t look into this kind of file',
  too_long: 'It is longer than what SovGuard reads whole',
  patterns_only: 'Only the word patterns looked at it, and the model didn\'t',
  model_failed: 'SovGuard\'s model failed while it checked this',
  model_late: 'SovGuard\'s model took too long',
  model_missing: 'SovGuard runs without its model at the moment',
  pass_refused: 'SovGuard didn\'t accept the pass from Junction41. Fetch a new one, then ask again',
  limit_reached: 'More was asked than the pass allows. Ask again later',
} as const;

export type SovguardProgramCode = keyof typeof FROM_PROGRAM;
export type SovguardAnswerCode = keyof typeof FROM_SOVGUARD;
export const SOVGUARD_PROGRAM_CODES = Object.freeze(Object.keys(FROM_PROGRAM)) as readonly SovguardProgramCode[];
export const SOVGUARD_ANSWER_CODES = Object.freeze(Object.keys(FROM_SOVGUARD)) as readonly SovguardAnswerCode[];

/** The sentence for a code of SovGuard's. */
export const answerSentence = (code: string): string =>
  `${Object.prototype.hasOwnProperty.call(FROM_SOVGUARD, code) ? FROM_SOVGUARD[code as SovguardAnswerCode] : 'SovGuard gave a reason that this version doesn\'t know. Update the program'}.`;

/** Nothing was checked, and why. It never leaves askSovguard: there it becomes the result. SovGuard's own start throws it. */
export class NotChecked extends Error {
  readonly code: SovguardProgramCode;
  /** With `busy`: when to ask again, in seconds. */
  readonly retryAfter: number | null;

  constructor(code: SovguardProgramCode, { field, retryAfter = null }: { field?: string; retryAfter?: number | null } = {}) {
    super(`${FROM_PROGRAM[code]}${field === undefined ? '' : ` (${field})`}${retryAfter === null ? '' : ` (${retryAfter} seconds)`}.`);
    this.name = 'NotChecked';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}
