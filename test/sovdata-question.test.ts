/**
 * Questions on a dataset. The vectors come from a second implementation, test/fixtures/make-question-vectors.py, and the
 * backend and the website run the same file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { canonicalize } from 'json-canonicalize';
import {
  MAX_ROW_BYTES,
  canonicalJson,
  checkQuestion,
  compareRows,
  ignoreCase,
  parseRow,
  pickRows,
  questionHash,
  rowTest,
  type Field,
  type Hashes,
  type Question,
} from '../src/sovdata/index';

interface Vectors {
  dataset: string;
  edition: number;
  fields: Field[];
  table: (string | { hex: string } | { text: string; bytes: number })[];
  cases: { name: string; question: string; rows: number[]; canonical: string; hash: string }[];
  refused: { name: string; question: string; message: string }[];
  characters: { refused: number[]; accepted: number[] };
  ignoreCase: { ranges: string[]; sha256: string };
}
const V: Vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sovdata-question-vectors.json'), 'utf8'));

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const H: Hashes = { sha256, blake2b: () => assert.fail('blake2b was called') };
const utf8 = (s: string) => new TextEncoder().encode(s);
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const TABLE = V.table.map((line) => {
  if (typeof line === 'string') return utf8(line);
  return 'hex' in line ? fromHex(line.hex) : utf8(line.text[0] + ' '.repeat(line.bytes - line.text.length) + line.text.slice(1));
});

const FIELDS: Field[] = [
  { name: 'n', type: 'number' },
  { name: 's', type: 'string' },
  { name: 'e', type: 'enum', values: ['a', 'b'] },
  { name: 'b', type: 'boolean' },
  { name: '__proto__', type: 'string' },
  { name: 'constructor', type: 'string' },
  { name: 'toString', type: 'string' },
];
const asked = (input: unknown, fields = FIELDS): Question => {
  const r = checkQuestion(input, fields);
  assert.ok(r.ok, r.ok ? '' : r.message);
  return r.question;
};
const refusal = (input: unknown): string => {
  const r = checkQuestion(input, FIELDS);
  assert.ok(!r.ok, 'the question was accepted');
  assert.deepEqual(Object.keys(r), ['ok', 'message']);
  return r.message;
};
const rows = (where: unknown, rest: object = {}) => ({ buy: 'rows', where, ...rest });
const where = (field: string, op: string, value: unknown) => rows([{ field, op, value }]);

test('every question of the vectors: its rows, its canonical text and its hash', () => {
  assert.ok(V.table.length === 54 && V.cases.length === 79);
  for (const c of V.cases) {
    const question = asked(JSON.parse(c.question), V.fields);
    const picked = pickRows(TABLE, question, V.fields);
    assert.deepEqual(picked.map((p) => p.index), c.rows, c.name);
    for (const { index, line } of picked) assert.equal(line, TABLE[index], `${c.name}: the line itself is handed over`);
    assert.equal(canonicalJson({ dataset: V.dataset, edition: V.edition, ...question }), c.canonical, c.name);
    assert.equal(questionHash(V.dataset, V.edition, question, H), c.hash, c.name);
  }
});

test('every refused question of the vectors, with its reason', () => {
  assert.equal(V.refused.length, 61);
  for (const c of V.refused) {
    assert.deepEqual(checkQuestion(JSON.parse(c.question), V.fields), { ok: false, message: c.message }, c.name);
  }
});

test('which characters a text to look for may hold', () => {
  const ask = (c: number) => checkQuestion(rows([{ field: 'title', op: 'contains', value: `a${String.fromCodePoint(c)}b` }]), V.fields);
  const message = 'where[0].value holds a control character, a line or paragraph separator, or a lone surrogate.';
  assert.ok(V.characters.refused.length === 71 && V.characters.accepted.length === 10);
  for (const c of V.characters.refused) assert.deepEqual(ask(c), { ok: false, message }, c.toString(16));
  for (const c of V.characters.accepted) assert.equal(ask(c).ok, true, c.toString(16));
});

test('this program ignores case in the same letters as every other', () => {
  const hex = (c: number) => c.toString(16).padStart(4, '0');
  const inRange = new Set<number>();
  let table = '';
  for (const range of V.ignoreCase.ranges) {
    const [from, to] = range.split('-').map((x) => parseInt(x, 16));
    for (let c = from; c <= to; c++) {
      inRange.add(c);
      assert.ok(ignoreCase(String.fromCodePoint(c)).length >= 1, 'no letter gets lost: the limit of contains counts on it');
      table += `${hex(c)} ${Array.from(ignoreCase(String.fromCodePoint(c)), (x) => hex(x.codePointAt(0)!)).join(' ')}\n`;
    }
  }
  assert.equal(createHash('sha256').update(table).digest('hex'), V.ignoreCase.sha256);
  for (let c = 0; c <= 0x10ffff; c++) {
    if (!inRange.has(c) && ignoreCase(String.fromCodePoint(c)) !== String.fromCodePoint(c)) assert.fail(`U+${hex(c)} is changed`);
  }
});

test('ignoring case does not depend on the letters around', () => {
  const next = randomSource(5);
  const letters = [...'aAzZ1 .-\u00df\u1e9e\u0130\u0131\u03a3\u03c3\u03c2\u0391\u0345\u0301\u00ad\u2019\u0416\u0531\u1f88\u01c5\uff21\u10a0\u1c90\u212a\ua7d2\u{1f600}\u{10400}'];
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: next(9) }, () => letters[next(letters.length)]);
    assert.equal(ignoreCase(text.join('')), text.map(ignoreCase).join(''), JSON.stringify(text));
  }
});

test('the order does not depend on the order the rows arrive in', () => {
  for (const c of V.cases) {
    const question = asked(JSON.parse(c.question), V.fields);
    const fits = rowTest(question, V.fields);
    const found = TABLE.map((line, index) => ({ row: parseRow(line), index })).filter((r) => fits(r.row));
    found.sort((a, b) => (a.index * 7) % 54 - (b.index * 7) % 54).sort(compareRows(question, V.fields));
    const limit = question.buy === 'rows' && question.limit ? question.limit : V.table.length;
    assert.deepEqual(found.slice(0, limit).map((r) => r.index), c.rows, c.name);
  }
});

test('a checked question holds its own parts and nothing else', () => {
  const list = ['a', 'b'];
  const input = rows([{ field: 'e', op: 'in', value: list }], { q: '', sort: { field: 'n', dir: 'desc' }, limit: 5 });
  const question = asked(input);
  assert.deepEqual(question, { buy: 'rows', where: [{ field: 'e', op: 'in', value: ['a', 'b'] }], sort: { field: 'n', dir: 'desc' }, limit: 5 });
  list.push('c');
  input.sort.field = 's';
  assert.deepEqual(question, { buy: 'rows', where: [{ field: 'e', op: 'in', value: ['a', 'b'] }], sort: { field: 'n', dir: 'desc' }, limit: 5 });
  assert.deepEqual(Object.keys(asked(rows([]))), ['buy', 'where']);
  assert.deepEqual(asked({ buy: 'whole' }), { buy: 'whole' });
});

test('a key that holds undefined is not there, unless nobody knows it', () => {
  const empty = { q: undefined, sort: undefined, limit: undefined };
  assert.deepEqual(asked(rows([], empty)), { buy: 'rows', where: [] });
  assert.deepEqual(asked({ buy: 'whole', where: undefined, ...empty }), { buy: 'whole' });
  assert.equal(refusal(rows(undefined)), 'where must be a list of conditions.');
  assert.equal(refusal(rows([], { offset: undefined })), 'offset is not a question field.');
  assert.equal(refusal({ buy: 'whole', offset: undefined }), 'offset is not allowed when buying the whole dataset.');
  for (const key of ['q', 'sort', 'limit']) {
    assert.notEqual(refusal(rows([], { [key]: null })), '');
    assert.equal(refusal({ buy: 'whole', [key]: null }), `${key} is not allowed when buying the whole dataset.`);
  }
});

test('a question that is not plain data is refused, and never throws', () => {
  const unreadable = 'The question could not be read.';
  // What is thrown can be hostile too: this one throws again when it is looked at.
  const thrown = new Proxy({}, { get() { throw new Error('get'); }, getPrototypeOf() { throw new Error('getPrototypeOf'); } });
  const thrower = (key: string) => Object.defineProperty({ buy: 'rows', where: [] }, key, { enumerable: true, get() { throw thrown; } });
  const revoked = (target: object) => {
    const r = Proxy.revocable(target, {});
    r.revoke();
    return r.proxy;
  };
  for (const key of ['buy', 'where', 'q', 'sort', 'limit']) assert.equal(refusal(thrower(key)), unreadable, key);
  assert.equal(refusal(revoked({})), unreadable);
  assert.equal(refusal(rows(revoked([]))), unreadable);
  assert.equal(refusal(rows([revoked({})])), unreadable);
  assert.equal(refusal(where('e', 'in', revoked([]))), unreadable);
  assert.equal(refusal(new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('no'); } })), unreadable);

  for (const x of [undefined, null, 7, 7n, 'rows', Symbol('rows'), () => 0, [], [where('n', 'eq', 1)]]) {
    assert.equal(refusal(x), 'The question must be an object.');
  }
  assert.equal(refusal(new Map([['buy', 'whole']])), 'buy must be rows or whole.');
  // Only its own properties are a question's.
  assert.equal(refusal(Object.create({ buy: 'whole' })), 'buy must be rows or whole.');
  assert.equal(refusal(Object.assign(Object.create({ where: [] }), { buy: 'rows' })), 'where must be a list of conditions.');
  assert.match(refusal(rows([Object.create({ field: 'n', op: 'eq', value: 1 })])), /^where\[0\]\.field is not/);
  assert.match(refusal(rows([Object.assign(Object.create({ op: 'eq' }), { field: 'n', value: 1 })])), /^where\[0\]\.op must be/);
  assert.match(refusal(rows([Object.assign(Object.create({ value: 1 }), { field: 'n', op: 'eq' })])), /^where\[0\]\.value is not/);
  assert.equal(refusal(rows([], { sort: Object.create({ field: 'n', dir: 'asc' }) })), 'sort.field is not a field this dataset declares.');

  const inherited = Object.create({ q: 'dune', sort: { field: 'n', dir: 'asc' }, limit: 3 });
  assert.deepEqual(asked(Object.assign(inherited, rows([]))), { buy: 'rows', where: [] });

  const cycle: Record<string, unknown> = rows([]);
  cycle.where = [cycle];
  assert.equal(refusal(cycle), 'where[0].buy is not a condition field.');
  const list: unknown[] = [];
  list.push(list);
  assert.match(refusal(where('e', 'in', list)), /holds a value that is not a enum/);
  assert.equal(refusal(rows([, { field: 'n', op: 'eq', value: 1 }])), 'where[0] must be {field, op, value}.');
  assert.match(refusal(where('n', 'in', [1, , 2])), /holds a value that is not a number/);
});

test('a list or a text of any length is refused at once', { timeout: 20000 }, () => {
  const endless = new Array(4294967295);
  assert.equal(refusal(rows(endless)), 'where has more than 8 conditions.');
  assert.equal(refusal(where('n', 'in', endless)), 'where[0].value must be a list of 1 to 32 values.');
  assert.equal(refusal(where('s', 'eq', 'x'.repeat(2 ** 26))), 'where[0].value is not a string this field accepts.');
  assert.equal(refusal(where('s', 'contains', 'x'.repeat(2 ** 26))), 'where[0].value is too long: contains takes at most 200 characters, where an emoji counts as two.');
  for (const length of [NaN, Infinity, 33, { valueOf: () => 33 }]) {
    const lying = new Proxy([1], { get: (t, key) => (key === 'length' ? length : Reflect.get(t, key)) });
    assert.equal(refusal(rows(lying)), 'where has more than 8 conditions.');
    assert.equal(refusal(where('n', 'in', lying)), 'where[0].value must be a list of 1 to 32 values.');
  }
});

test('a value that changes while it is read is checked and kept as one', () => {
  let reads = 0;
  const changing = (first: unknown, then: unknown) => ({ enumerable: true, get: () => (reads++ === 0 ? first : then) });
  const condition = Object.defineProperty({ field: 'n', op: 'eq' }, 'value', changing(5, 'five'));
  assert.deepEqual(asked(rows([condition])), rows([{ field: 'n', op: 'eq', value: 5 }]));
  assert.equal(reads, 1);
  for (const [key, first, then] of [['q', 'dune', {}], ['limit', 3, 1e9], ['sort', { field: 'n', dir: 'asc' }, 7]] as const) {
    reads = 0;
    assert.deepEqual(asked(Object.defineProperty(rows([]), key, changing(first, then))), rows([], { [key]: first }));
    assert.equal(reads, 1);
  }
  const list = new Proxy([1, 2], { get: (t, key) => (key === '1' ? (reads++ === 1 ? 2 : 'two') : Reflect.get(t, key)) });
  assert.deepEqual(asked(where('n', 'in', list)), where('n', 'in', [1, 2]));
  reads = 0;
  const growing = new Proxy([1, 2, 3], { get: (t, key) => (key === 'length' ? { valueOf: () => (reads++ === 0 ? 1 : 3) } : Reflect.get(t, key)) });
  assert.deepEqual(asked(where('n', 'in', growing)), where('n', 'in', [1]));
});

test('a field named like an inherited property reads only the row\'s own', () => {
  const line = utf8('{"__proto__":"mine","n":1}');
  const other = utf8('{"n":2,"__proto__":{"toString":"theirs"}}');
  for (const name of ['__proto__', 'constructor', 'toString']) {
    const any = asked(where(name, 'contains', ''));
    assert.deepEqual(pickRows([line, other], any, FIELDS), name === '__proto__' ? [{ index: 0, line }] : [], name);
    const sorted = asked(rows([], { sort: { field: name, dir: 'desc' } }));
    assert.deepEqual(pickRows([other, line], sorted, FIELDS).map((r) => r.index), name === '__proto__' ? [1, 0] : [0, 1], name);
  }
  const inherited = Object.assign(Object.create({ n: 1, s: 'theirs' }), { b: true });
  assert.equal(rowTest(asked(where('n', 'eq', 1)), FIELDS)(inherited), false);
  assert.equal(rowTest(asked(rows([], { q: 'theirs' })), FIELDS)(inherited), false);
  const order = compareRows(asked(rows([], { sort: { field: 'n', dir: 'asc' } })), FIELDS);
  assert.ok(order({ row: inherited, index: 0 }, { row: { n: 2 }, index: 1 }) > 0, 'no value of its own: last');
  assert.ok(order({ row: null, index: 0 }, { row: { n: 2 }, index: 1 }) > 0);
});

test('a row is one JSON object in strict UTF-8', () => {
  assert.deepEqual(parseRow(utf8(' {"a":1,"a":[2]}\r\n')), { a: [2] });
  assert.deepEqual(parseRow(utf8('{"a":"\u2028\u00e9\u{1f600}"}')), { a: '\u2028\u00e9\u{1f600}' });
  assert.ok(Object.hasOwn(parseRow(utf8('{"__proto__":1}'))!, '__proto__'));
  for (const text of ['', ' ', 'null', 'true', '1', '"a"', '[]', '[{}]', '{', '{"a":1,}', "{'a':1}", '{"a":1}{"a":1}', '{"a":NaN}', '{"a":01}', '\ufeff{}']) {
    assert.equal(parseRow(utf8(text)), null, JSON.stringify(text));
  }
  // {"a":"?"} with, for the ?, a byte that stands alone, an overlong form, half a surrogate pair, a number past U+10FFFF, a cut form.
  for (const bad of ['ff', 'c0af', 'eda080', 'f4908080', 'e282']) {
    assert.equal(parseRow(fromHex('7b2261223a22' + bad + '227d')), null, bad);
    assert.deepEqual(parseRow(utf8('{}')), {}, 'the next row is read as usual');
  }
  assert.equal(parseRow('{}' as unknown as Uint8Array), null);
  assert.equal(parseRow(utf8('{}').buffer as unknown as Uint8Array), null);
  assert.deepEqual(parseRow(new Uint8Array(utf8('xx{}x')).subarray(2, 4)), {});
});

test('a computer without the memory to read a row is no verdict on the row', (t) => {
  t.mock.method(JSON, 'parse', () => { throw new RangeError('Array buffer allocation failed'); });
  assert.throws(() => parseRow(utf8('{"a":1}')), RangeError);
});

test('whatever else goes wrong in the reader is no verdict on the row either', (t) => {
  // Firefox has an error of its own for too much recursion.
  const gaveUp = Object.assign(new Error('too much recursion'), { name: 'InternalError' });
  t.mock.method(JSON, 'parse', () => { throw gaveUp; });
  assert.throws(() => parseRow(utf8('{"a":1}')), gaveUp);
});

test('bytes that are no text, and text that is no JSON, are no row', () => {
  assert.equal(parseRow(new Uint8Array([0x7b, 0xff, 0x7d])), null);
  assert.equal(parseRow(utf8('{"a":')), null);
});

test('no row can make the reader itself give up', () => {
  for (const open of ['[', '{"a":']) {
    const deep = `{"a":${open.repeat(Math.floor((MAX_ROW_BYTES - 5) / open.length))}`;
    assert.equal(parseRow(utf8(deep)), null);
  }
  const depth = Math.floor((MAX_ROW_BYTES - 6) / 2);
  assert.notEqual(parseRow(utf8(`{"a":${'['.repeat(depth)}${']'.repeat(depth)}}`)), null);
});

test('a line of more than 262144 bytes is no row, and is not even read', () => {
  assert.equal(MAX_ROW_BYTES, 262144);
  const spaces = (bytes: number) => utf8('{"a":1' + ' '.repeat(bytes - 7) + '}');
  assert.deepEqual(parseRow(spaces(262144)), { a: 1 });
  assert.equal(parseRow(spaces(262145)), null);
  const whole = TextDecoder.prototype.decode;
  TextDecoder.prototype.decode = () => assert.fail('it was decoded');
  try {
    assert.equal(parseRow(spaces(262145)), null);
  } finally {
    TextDecoder.prototype.decode = whole;
  }
});

/** What some code prints that uses pickRows, parseRow and utf8, in a program of its own with a heap of 512 MB. */
function inSmallHeap(code: string): string {
  const file = JSON.stringify(path.join(__dirname, '..', 'src', 'sovdata', 'question.ts'));
  const start = `const { pickRows, parseRow } = require(${file}); const utf8 = (s) => new TextEncoder().encode(s);`;
  // The same loader as this test runs under.
  const r = spawnSync(process.execPath, [...process.execArgv, '--max-old-space-size=512', '-e', start + code], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.signal ?? r.status}: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
}

test('hostile rows do not fill the memory', () => {
  const nested = (bytes: string) => `'['.repeat((${bytes}) / 2) + ']'.repeat((${bytes}) / 2)`;
  assert.equal(inSmallHeap(`console.log(parseRow(utf8('{"a":' + ${nested('20 * 2 ** 20')} + '}')))`), 'null');
  const many = `
    const deep = ${nested('1000')};
    const lines = (function* () { for (let i = 0; i < 20000; i++) yield utf8('{"n":' + i + ',"a":' + deep + '}'); })();
    const picked = pickRows(lines, { buy: 'rows', where: [], sort: { field: 'n', dir: 'desc' } }, [{ name: 'n', type: 'number' }]);
    console.log(picked.length, picked[0].index, Object.keys(picked[0]).join());`;
  assert.equal(inSmallHeap(many), '20000 19999 index,line');
});

test('a line that is not a row is never picked, and still counts in the numbering', () => {
  const lines = ['{"n":1}', 'not json', '[1]', '{"n":2}', ''].map(utf8);
  const numbers = (question: Question) => pickRows(lines, question, FIELDS).map((p) => p.index);
  assert.deepEqual(numbers({ buy: 'whole' }), [0, 3]);
  assert.deepEqual(numbers({ buy: 'rows', where: [] }), [0, 3]);
  assert.deepEqual(numbers({ buy: 'rows', where: [], sort: { field: 'n', dir: 'desc' }, limit: 1 }), [3]);
  for (const x of [null, undefined, [], 'row', 7]) {
    assert.equal(rowTest({ buy: 'whole' }, FIELDS)(x), false);
    assert.equal(rowTest({ buy: 'rows', where: [] }, FIELDS)(x), false);
  }
  const once = (function* () { yield* lines; })();
  assert.deepEqual(pickRows(once, { buy: 'rows', where: [] }, FIELDS).length, 2, 'lines may be read only once');
});

test('a question that does not fit the fields runs nowhere', () => {
  const bad = [
    { buy: 'rows', where: [{ field: 'n', op: 'like', value: 1 }] },
    { buy: 'rows', where: [{ field: 'gone', op: 'eq', value: 1 }] },
    { buy: 'rows', where: [], sort: { field: 'b', dir: 'asc' } },
    { buy: 'rows', where: [], q: null },
    { buy: 'rows', where: [], limit: null },
    { buy: 'rows' },
    { buy: 'all' },
  ] as unknown as Question[];
  for (const question of bad) {
    const { message } = checkQuestion(question, FIELDS) as { message: string };
    for (const run of [rowTest, compareRows]) assert.throws(() => run(question, FIELDS), { name: 'TypeError', message });
    assert.throws(() => pickRows([], question, FIELDS), { name: 'TypeError', message });
  }
});

test('the hash is over the question, the dataset and the edition only', () => {
  const question = asked(rows([{ field: 'n', op: 'lte', value: 100 }], { q: 'dune', sort: { field: 'n', dir: 'asc' }, limit: 9 }));
  const hash = questionHash('movies', 3, question, H);
  const text = '{"buy":"rows","dataset":"movies","edition":3,"limit":9,"q":"dune","sort":{"dir":"asc","field":"n"},"where":[{"field":"n","op":"lte","value":100}]}';
  assert.equal(hash, createHash('sha256').update(text).digest('hex'));
  // A sale's terms hold a question among other things. Those don't count, and can't take the place of what was passed.
  const terms = { ...question, v: 2, dataset: 'other', edition: 9, rows: 4, price: '0.001', sale: 1, sealTo: 'ab' };
  assert.equal(questionHash('movies', 3, terms, H), hash);
  assert.deepEqual(pickRows([utf8('{"n":1,"s":"Dune"}')], terms, FIELDS).length, 1);
  assert.equal(
    questionHash('movies', 3, { buy: 'rows', where: [], q: '' }, H),
    questionHash('movies', 3, { buy: 'rows', where: [] }, H),
    'an empty q is no q',
  );
  const others = [questionHash('movies', 4, question, H), questionHash('movie', 3, question, H), questionHash('movies', 3, { buy: 'whole' }, H)];
  assert.equal(new Set([hash, ...others]).size, 4);
});

/** The same numbers on every run. */
function randomSource(seed: number): (below: number) => number {
  let x = seed;
  return (below) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * below);
  };
}

test('canonicalJson writes what json-canonicalize writes', () => {
  const next = randomSource(41);
  const pick = <T>(list: readonly T[]): T => list[next(list.length)];
  const letters = ['a', 'B', '\u00e9', 'e\u0301', '"', '\\', '/', '\n', '\u0000', '\u001f', '\u007f', '\u2028', '\ue000', '\uffff', '\u{1f600}', '\u{10000}', '1', '10', '9', '__proto__'];
  const text = () => Array.from({ length: next(4) }, () => pick(letters)).join('');
  const number = () => pick([
    () => next(1000) - 500,
    () => (next(2 ** 32) - 2 ** 31) / 10 ** next(12),
    () => next(2 ** 32) * 10 ** (next(600) - 300),
    () => pick([0, -0, 1e21, 1e20, 999999999999999900000, 1e-6, 1e-7, 5e-324, Number.MAX_VALUE, 2 ** 53, 12345678901234567890]),
  ])();
  const value = (depth: number): unknown => {
    const kind = next(depth > 3 ? 4 : 7);
    if (kind < 4) return [null, next(2) === 0, number(), text()][kind];
    if (kind === 4) return Array.from({ length: next(5) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: next(6) }, () => [text(), value(depth + 1)]));
  };
  const seen = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const v = [value(0), value(0), value(0)];
    const written = canonicalJson(v);
    assert.equal(written, canonicalize(v));
    assert.equal(canonicalJson(JSON.parse(written)), written);
    seen.add(written);
  }
  assert.ok(seen.size > 490, `only ${seen.size} different values`);
});

test('canonicalJson throws on anything that is not plain JSON', () => {
  class Named { a = 1; }
  const cycle: unknown[] = [];
  cycle.push(cycle);
  const bad: [string, unknown][] = [
    ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ['undefined', undefined], ['a bigint', 1n],
    ['a symbol', Symbol('a')], ['a function', () => 0], ['a date', new Date(0)], ['a map', new Map()], ['bytes', new Uint8Array(2)],
    ['a class', new Named()], ['a boxed string', new String('a')], ['inherited values', Object.create({ a: 1 })],
    ['a lone high surrogate', 'a\ud83d'], ['a lone low surrogate', '\ude00a'], ['a swapped pair', '\ude00\ud83d'],
    ['a lone surrogate in a key', { ['\ud83d']: 1 }], ['a hole in a list', [1, , 2]],
  ];
  for (const [what, v] of bad) {
    assert.throws(() => canonicalJson(v), /^TypeError: Not plain JSON: /, what);
    assert.throws(() => canonicalJson({ a: [v] }), /^TypeError: Not plain JSON: /, `${what}, inside`);
  }
  assert.throws(() => canonicalJson(cycle));
  assert.equal(canonicalJson(Object.assign(Object.create(null), { b: 1, a: '\u{1f600}' })), '{"a":"\u{1f600}","b":1}');
  const named = Object.assign([1], { a: 1 });
  const hidden = Object.defineProperty({ b: 1, [Symbol('c')]: 1 }, 'd', { value: 1 });
  assert.equal(canonicalJson([named, hidden]), '[[1],{"b":1}]', 'left out, as JSON.stringify does');
  assert.equal(canonicalJson(vm.runInNewContext('({ b: [1], a: {} })')), '{"a":{},"b":[1]}', 'made in another window');
});
