/**
 * A question on a dataset: the whole of it, or the rows that fit some conditions, in an order, up to a limit. The seller
 * answers it, the buyer checks the answer, Junction41 checks it again in a dispute, and all of them by the rules here.
 *
 *  - A row is a line of at most 262144 bytes holding one JSON object. Of duplicate keys the last one counts, as
 *    JSON.parse has it.
 *  - A column counts only if the row itself has it and its value has the declared type. Nothing is converted. In an enum
 *    column any text counts, also a value the catalog doesn't declare.
 *  - Numbers are JavaScript numbers, so 12345678901234567890 equals 12345678901234567891. One too large to be a number
 *    counts as missing.
 *  - eq and in compare exactly. gte and lte include the bound. contains ignores case (`ignoreCase`) and looks for a text
 *    of at most 200 characters.
 *  - q is searched, ignoring case, in the row's string and enum columns, each on its own.
 *  - Sort: numbers by value, text by UTF-16 code units, missing values last in both directions, ties by row number.
 *    The limit comes after the sort.
 *
 * The same rules a second time, in Python: test/fixtures/make-question-vectors.py.
 */
import { toHex } from './bytes.js';
import { canonicalJson } from './canonical.js';
import type { Hashes } from './hashes.js';

/** A column that the catalog declares. `values` belongs to an enum. */
export interface Field {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'enum';
  values?: string[];
}

export type Scalar = string | number | boolean;

/** `value` is a list for `in`, and one value otherwise. */
export interface Condition {
  field: string;
  op: 'eq' | 'in' | 'gte' | 'lte' | 'contains';
  value: Scalar | Scalar[];
}

export interface Sort {
  field: string;
  dir: 'asc' | 'desc';
}

export type Question = { buy: 'whole' } | { buy: 'rows'; where: Condition[]; q?: string; sort?: Sort; limit?: number };

export type CheckedQuestion = { ok: true; question: Question } | { ok: false; message: string };

/** The most rows one sale holds. */
export const MAX_SALE_ROWS = 20000;

/** The most content one sale holds: 100 MB. */
export const MAX_SALE_BYTES = 104857600;

/** A longer line is no row: a text that long is sold as a file. Read as JSON, it could fill the memory of whoever checks it. */
export const MAX_ROW_BYTES = 262144;

/** The canonical text of a question. A sale's terms, at most 8192 bytes, hold the question and a few hundred bytes more. */
const MAX_QUESTION_BYTES = 7168;

const MAX_CONDITIONS = 8;
const MAX_IN_VALUES = 32;
const MAX_TEXT = 256;
/**
 * A text to look for, in UTF-16 code units. For one longer than 250, V8 goes over the same places again and again, and a
 * few hundred long rows would keep whoever checks them busy for minutes. `Q` has the same limit.
 */
const MAX_SEARCHED = 200;
const QUESTION_KEYS = ['buy', 'where', 'q', 'sort', 'limit'];
const OPS = ['eq', 'in', 'gte', 'lte', 'contains'];
/** Up to 200 characters, ending on a letter, a number, ? or !. */
const Q = /^[a-z0-9](?:[a-z0-9 _.,:;!?'"()-]{0,198}[a-z0-9?!])?$/;
/** Controls, line and paragraph separators, and (with the `u` flag) a surrogate that stands alone. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u;
const UNSAFE_MESSAGE = 'holds a control character, a line or paragraph separator, or a lone surrogate.';

/**
 * Everything up to the Armenian capitals, and the usual dashes and quotes. All letters here that have a case are in CASED,
 * so a text of these can be lowered at once, several times faster: whoever asks a price makes a seller's machine do this.
 */
const LOWERED_AT_ONCE = /^[\0-\u0556\u2000-\u206f]*$/;
/** Latin, Greek, Cyrillic, Armenian and full-width Latin. */
const CASED = /[A-Z\u00c0-\u00de\u0100-\u024f\u0370-\u03ff\u0400-\u052f\u0531-\u0556\u1e00-\u1eff\u1f00-\u1fff\uff21-\uff3a]+/g;

/**
 * Two texts that differ only in case come out the same: the letters of CASED in lower case, and a final sigma as a
 * sigma. Other letters stay as they are, because their lower case depends on how new the program is, and then two
 * programs would pick different rows.
 */
export function ignoreCase(text: string): string {
  const lower = LOWERED_AT_ONCE.test(text) ? text.toLowerCase() : text.replace(CASED, (letters) => letters.toLowerCase());
  return lower.replace(/\u03c2/g, '\u03c3');
}

type JsonObject = Record<string, unknown>;

function isObject(x: unknown): x is JsonObject {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function has(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

/** An object's own property: every object also inherits a `constructor` and a `__proto__`. */
function own(o: JsonObject, key: string): unknown {
  return has(o, key) ? o[key] : undefined;
}

function isNumber(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function isText(x: unknown): x is string {
  return typeof x === 'string';
}

function isUnsafe(x: unknown): boolean {
  return isText(x) && UNSAFE_TEXT.test(x);
}

/** Counted in characters: an emoji is one. */
function isLonger(text: string, max: number): boolean {
  let n = 0;
  for (const _ of text) if (++n > max) return true;
  return false;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** A copy of a list, or null if it is longer than `max`, however long that is. */
function shortList(list: unknown[], max: number): unknown[] | null {
  const length = Number(list.length);
  if (!(length <= max)) return null;
  const copy: unknown[] = [];
  for (let i = 0; i < length; i++) copy.push(list[i]);
  return copy;
}

function opFits(op: string, type: Field['type']): boolean {
  if (op === 'gte' || op === 'lte') return type === 'number';
  if (op === 'contains') return type === 'string';
  return true;
}

function valueFits(value: unknown, field: Field): value is Scalar {
  switch (field.type) {
    case 'string': return isText(value) && !isLonger(value, MAX_TEXT);
    case 'enum': return isText(value) && field.values!.includes(value);
    case 'number': return isNumber(value);
    case 'boolean': return typeof value === 'boolean';
    default: return false;
  }
}

/** Each checker returns what it checked, or the reason why not, and reads each property once. */
function checkCondition(input: unknown, fields: Field[], at: string): Condition | string {
  if (!isObject(input)) return `${at} must be {field, op, value}.`;
  for (const key of Object.keys(input)) {
    if (key !== 'field' && key !== 'op' && key !== 'value') return `${at}.${key} is not a condition field.`;
  }
  const name = own(input, 'field');
  const field = fields.find((f) => f.name === name);
  if (!field) return `${at}.field is not a field this dataset declares.`;
  const op = own(input, 'op');
  if (!isText(op) || !OPS.includes(op)) return `${at}.op must be one of ${OPS.join(', ')}.`;
  if (!opFits(op, field.type)) {
    return `${at}.op ${op} does not fit a ${field.type} field (gte and lte take a number field, contains a string field).`;
  }
  const value = own(input, 'value');
  const badList = `${at}.value must be a list of 1 to ${MAX_IN_VALUES} values.`;
  if (op === 'in' && Array.isArray(value)) {
    const list = shortList(value, MAX_IN_VALUES);
    if (!list) return badList;
    if (list.some(isUnsafe)) return `${at}.value ${UNSAFE_MESSAGE}`;
    if (list.length === 0) return badList;
    if (!list.every((v) => valueFits(v, field))) return `${at}.value holds a value that is not a ${field.type} this field accepts.`;
    return { field: field.name, op, value: list as Scalar[] };
  }
  if (isUnsafe(value)) return `${at}.value ${UNSAFE_MESSAGE}`;
  if (op === 'in') return badList;
  // Counted in the text that is looked for. Ignoring case makes none shorter, but U+0130 becomes two units.
  if (op === 'contains' && isText(value) && ignoreCase(value).length > MAX_SEARCHED) {
    return `${at}.value is too long: contains takes at most ${MAX_SEARCHED} characters, where an emoji counts as two.`;
  }
  if (!valueFits(value, field)) return `${at}.value is not a ${field.type} this field accepts.`;
  return { field: field.name, op: op as Condition['op'], value };
}

function checkSort(input: unknown, fields: Field[]): Sort | string {
  if (!isObject(input)) return 'sort must be {field, dir}.';
  for (const key of Object.keys(input)) {
    if (key !== 'field' && key !== 'dir') return `sort.${key} is not a sort field.`;
  }
  const name = own(input, 'field');
  const field = fields.find((f) => f.name === name);
  if (!field) return 'sort.field is not a field this dataset declares.';
  if (field.type === 'boolean') return 'sort.field is a boolean field, and only number, string and enum fields sort.';
  const dir = own(input, 'dir');
  if (dir !== 'asc' && dir !== 'desc') return 'sort.dir must be asc or desc.';
  return { field: field.name, dir };
}

function check(input: unknown, fields: Field[]): Question | string {
  if (!isObject(input)) return 'The question must be an object.';
  const buy = own(input, 'buy');
  if (buy !== 'rows' && buy !== 'whole') return 'buy must be rows or whole.';
  for (const key of Object.keys(input)) {
    const known = QUESTION_KEYS.includes(key);
    if (buy === 'rows' && !known) return `${key} is not a question field.`;
    if (buy === 'whole' && key !== 'buy' && !(known && input[key] === undefined)) return `${key} is not allowed when buying the whole dataset.`;
  }
  if (buy === 'whole') return { buy };

  const where = own(input, 'where');
  if (!Array.isArray(where)) return 'where must be a list of conditions.';
  const conditions = shortList(where, MAX_CONDITIONS);
  if (!conditions) return `where has more than ${MAX_CONDITIONS} conditions.`;
  const question: Question = { buy, where: [] };
  for (const [i, c] of conditions.entries()) {
    const condition = checkCondition(c, fields, `where[${i}]`);
    if (typeof condition === 'string') return condition;
    question.where.push(condition);
  }
  const q = own(input, 'q');
  if (q !== undefined && q !== '') {
    if (isUnsafe(q)) return `q ${UNSAFE_MESSAGE}`;
    if (!isText(q) || !Q.test(q)) return 'q is not a valid question.';
    question.q = q;
  }
  const order = own(input, 'sort');
  if (order !== undefined) {
    const sort = checkSort(order, fields);
    if (typeof sort === 'string') return sort;
    question.sort = sort;
  }
  const limit = own(input, 'limit');
  if (limit !== undefined) {
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_SALE_ROWS) {
      return `limit must be a whole number from 1 to ${MAX_SALE_ROWS}.`;
    }
    question.limit = limit;
  }
  if (utf8(canonicalJson(question)).length > MAX_QUESTION_BYTES) return 'The question is too long.';
  return question;
}

/**
 * Is this a question on a dataset with these fields? The question comes back rebuilt from its checked parts: no empty
 * `q`, and no key that holds undefined. `input` may be anything: this never throws. `fields` is a checked catalog's.
 */
export function checkQuestion(input: unknown, fields: Field[]): CheckedQuestion {
  try {
    const question = check(input, fields);
    return typeof question === 'string' ? { ok: false, message: question } : { ok: true, question };
  } catch {
    // Nothing is asked of what was thrown: it may be as hostile as the input.
    return { ok: false, message: 'The question could not be read.' };
  }
}

/** The question in something that may hold more, such as the terms of a sale. */
function questionIn(from: Question): Question {
  if (from.buy !== 'rows') return { buy: from.buy };
  const question: Question = { buy: 'rows', where: from.where };
  if (from.q !== undefined && from.q !== '') question.q = from.q;
  if (from.sort !== undefined) question.sort = from.sort;
  if (from.limit !== undefined) question.limit = from.limit;
  return question;
}

/**
 * One fingerprint for one question on one edition. Take the question from checkQuestion: the price, the row count and
 * whatever else a sale's terms hold are not part of it.
 */
export function questionHash(dataset: string, edition: number, question: Question, h: Hashes): string {
  const text = canonicalJson({ dataset, edition, ...questionIn(question) });
  return toHex(h.sha256(utf8(text)));
}

/** For the code that runs a question. One that breaks a rule runs nowhere, instead of fitting the wrong rows. */
function checked(question: Question, fields: Field[]): Question {
  const r = checkQuestion(questionIn(question), fields);
  if (!r.ok) throw new TypeError(r.message);
  return r.question;
}

/** `contains` gets its value from `ignoreCase`. */
function holds(v: unknown, { op, value }: Condition): boolean {
  switch (op) {
    case 'eq': return v === value;
    case 'in': return (value as unknown[]).includes(v);
    case 'gte': return isNumber(v) && v >= (value as number);
    case 'lte': return isNumber(v) && v <= (value as number);
    case 'contains': return isText(v) && ignoreCase(v).includes(value as string);
    default: return false;
  }
}

/** Does a row fit the question? Order and limit aside. Throws if the question doesn't fit the fields. */
export function rowTest(question: Question, fields: Field[]): (row: unknown) => boolean {
  const asked = checked(question, fields);
  if (asked.buy === 'whole') return isObject;
  const where = asked.where.map((c) => (c.op === 'contains' ? { ...c, value: ignoreCase(c.value as string) } : c));
  // Its characters are small ASCII letters and signs already.
  const q = asked.q;
  const textColumns = fields.filter((f) => f.type === 'string' || f.type === 'enum').map((f) => f.name);
  return (row) => isObject(row)
    && where.every((c) => holds(own(row, c.field), c))
    && (q === undefined || textColumns.some((name) => holds(own(row, name), { field: name, op: 'contains', value: q })));
}

type SortValue = string | number | undefined;

/** What a row is sorted by, and the order of two such values with the numbers of their rows. */
function sorting(question: Question, fields: Field[]): {
  valueOf: (row: unknown) => SortValue;
  compare: (x: SortValue, xIndex: number, y: SortValue, yIndex: number) => number;
} {
  const asked = checked(question, fields);
  const sort = asked.buy === 'rows' ? asked.sort : undefined;
  if (!sort) return { valueOf: () => undefined, compare: (_x, xIndex, _y, yIndex) => xIndex - yIndex };
  const isValue = fields.some((f) => f.name === sort.field && f.type === 'number') ? isNumber : isText;
  const up = sort.dir === 'asc' ? 1 : -1;
  return {
    valueOf: (row) => {
      const v = isObject(row) ? own(row, sort.field) : undefined;
      return isValue(v) ? v : undefined;
    },
    compare: (x, xIndex, y, yIndex) => {
      if (x === undefined || y === undefined) {
        if (x !== undefined) return -1;
        if (y !== undefined) return 1;
      } else if (x !== y) {
        return x < y ? -up : up;
      }
      return xIndex - yIndex;
    },
  };
}

export interface NumberedRow {
  row: unknown;
  index: number;
}

/** The order of the answer, for Array.sort. Two rows are never equal. Throws if the question doesn't fit the fields. */
export function compareRows(question: Question, fields: Field[]): (a: NumberedRow, b: NumberedRow) => number {
  const { valueOf, compare } = sorting(question, fields);
  return (a, b) => compare(valueOf(a.row), a.index, valueOf(b.row), b.index);
}

/** Refuses bytes that aren't UTF-8, and keeps a byte order mark, which then isn't JSON. */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The row in one line, or null if the line isn't exactly one JSON object in UTF-8, or has more than MAX_ROW_BYTES. */
export function parseRow(line: Uint8Array): object | null {
  if (!(line instanceof Uint8Array) || line.length > MAX_ROW_BYTES) return null;
  try {
    const row: unknown = JSON.parse(UTF8.decode(line));
    return isObject(row) ? row : null;
  } catch (e) {
    if (e instanceof SyntaxError || e instanceof TypeError) return null;
    throw e; // No memory left, or a reader that gave up: that says nothing about the row.
  }
}

/**
 * The answer to a question: the lines themselves, untouched, with their numbers from 0. A line that isn't a row is never
 * picked, but has a number. It keeps the lines it picks, and of each row only the value it is sorted by: a row read as
 * JSON can take many times the memory of its line.
 */
export function pickRows(lines: Iterable<Uint8Array>, question: Question, fields: Field[]): { index: number; line: Uint8Array }[] {
  const fits = rowTest(question, fields);
  const { valueOf, compare } = sorting(question, fields);
  const found: { index: number; line: Uint8Array; value: SortValue }[] = [];
  let index = 0;
  for (const line of lines) {
    const row = parseRow(line);
    if (fits(row)) found.push({ index, line, value: valueOf(row) });
    index++;
  }
  found.sort((a, b) => compare(a.value, a.index, b.value, b.index));
  const limit = question.buy === 'rows' ? question.limit : undefined;
  return found.slice(0, limit).map((r) => ({ index: r.index, line: r.line }));
}
