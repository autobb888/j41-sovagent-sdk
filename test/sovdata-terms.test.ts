/**
 * The terms of a sale, and prices. The goldens come from test/fixtures/dataset-terms-goldens.py, which works out the
 * canonical text, the amount and the lines a second time; the backend, the dispatcher and the website run the same file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalJson,
  checkQuestion,
  priceText,
  questionHash,
  saleAmount,
  saleLines,
  saleSize,
  saleTerms,
  sealedSaleTerms,
  units,
  type Hashes,
  type SaleRecord,
  type SaleTerms,
} from '../src/sovdata/index';
import { visible } from '../src/sovdata/values';

type Json = Record<string, unknown>;
interface Goldens {
  records: Record<string, SaleRecord>;
  v2: { name: string; record: string; input: Json; canonical: string; hash: string; amount: string; lines: string[] }[];
  v2Refused: { name: string; record: string; input: unknown; message: string }[];
  v3: Goldens['v2'];
  v3Refused: Goldens['v2Refused'];
  hireLines: { name: string; params: { amount: number }; datasetTerms: Json; termsHash: string; line: string }[];
}
const RAW = fs.readFileSync(path.join(__dirname, 'fixtures', 'dataset-terms-goldens.json'), 'utf8');
const V: Goldens = JSON.parse(RAW);
const H: Hashes = {
  sha256: (b) => new Uint8Array(createHash('sha256').update(b).digest()),
  blake2b: () => assert.fail('blake2b was called'),
};
const ORCHARD = V.records['orchard-2026'];
const SHA = 'ab'.repeat(32);
const SEAL_TO = 'cd'.repeat(43);

const rows = (over: Json = {}): Json => ({
  v: 2, dataset: 'orchard-2026', edition: 3, editionSha256: SHA, buy: 'rows',
  where: [{ field: 'weight_g', op: 'gte', value: 150 }, { field: 'color', op: 'in', value: ['red', 'green'] }],
  q: 'ripe', sort: { field: 'weight_g', dir: 'desc' }, limit: 100, rows: 100, price: '0.001', sale: 1734330000, sealTo: SEAL_TO, ...over,
});
const whole = (over: Json = {}): Json => ({
  v: 2, dataset: 'orchard-2026', edition: 3, editionSha256: SHA, buy: 'whole', price: '25', sale: 1734330000, sealTo: SEAL_TO, ...over,
});
const accepted = (input: unknown, record = ORCHARD) => {
  const r = saleTerms(input, record, H);
  assert.ok(r.ok, r.ok ? '' : r.message);
  return r;
};
const refusal = (input: unknown, record = ORCHARD): string => {
  const r = saleTerms(input, record, H);
  assert.ok(!r.ok, 'the terms were accepted');
  assert.deepEqual(Object.keys(r), ['ok', 'message']);
  return r.message;
};
const NOT_PLAIN = 'The terms must be plain data of at most 1000 values.';

test('every sale of the goldens: its canonical text, hash, amount and lines', () => {
  assert.equal(V.v2.length, 38);
  for (const g of V.v2) {
    const r = accepted(g.input, V.records[g.record]);
    assert.equal(r.canonical, g.canonical, g.name);
    assert.equal(r.hash, g.hash, g.name);
    assert.deepEqual(r.terms, JSON.parse(g.canonical), g.name);
    assert.equal(saleAmount(r.terms), g.amount, g.name);
    assert.deepEqual(saleLines(r.terms), g.lines, g.name);
    assert.deepEqual(saleTerms(r.terms, V.records[g.record], H), r, `${g.name}: accepted terms are accepted again, unchanged`);
  }
});

test('every refused sale of the goldens, with its reason', () => {
  assert.equal(V.v2Refused.length, 121);
  for (const g of V.v2Refused) assert.deepEqual(saleTerms(g.input, V.records[g.record], H), { ok: false, message: g.message }, g.name);
});

const sealedRows = ({ sale, ...over }: Json = {}): Json => {
  const { sale: _, ...rest } = rows({ v: 3, bytes: 8123, ...over });
  return sale === undefined ? rest : { ...rest, sale };
};

test('every sealed sale of the goldens: its canonical text, hash, amount and lines', () => {
  assert.equal(V.v3.length, 7);
  for (const g of V.v3) {
    const r = sealedSaleTerms(g.input, V.records[g.record], H);
    assert.ok(r.ok, `${g.name}: ${r.ok ? '' : r.message}`);
    assert.equal(r.canonical, g.canonical, g.name);
    assert.equal(r.hash, g.hash, g.name);
    assert.deepEqual(r.terms, JSON.parse(g.canonical), g.name);
    assert.equal(saleAmount(r.terms), g.amount, g.name);
    assert.deepEqual(saleLines(r.terms), g.lines, g.name);
    assert.deepEqual(sealedSaleTerms(r.terms, V.records[g.record], H), r, `${g.name}: accepted terms are accepted again, unchanged`);
  }
});

test('every refused sealed sale of the goldens, with its reason', () => {
  assert.equal(V.v3Refused.length, 28);
  for (const g of V.v3Refused) assert.deepEqual(sealedSaleTerms(g.input, V.records[g.record], H), { ok: false, message: g.message }, g.name);
  const skill: SaleRecord = { datasetId: 'orchard-2026', kind: 'package', fields: [] };
  assert.deepEqual(sealedSaleTerms(sealedRows(), skill, H), { ok: false, message: 'A skill is only sold whole.' });
});

test('rules/hire-kinds.json has the sealed sales of the goldens, for other programs', () => {
  const { saleTerms: { records, examples, refused } } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'hire-kinds.json'), 'utf8'));
  for (const [name, record] of Object.entries(records)) assert.deepEqual(record, V.records[name]);
  assert.deepEqual(examples, V.v3.map((g) => ({ what: g.name, record: g.record, given: g.input, text: g.canonical, hash: g.hash, amount: g.amount })));
  assert.deepEqual(refused, V.v3Refused.map((g) => ({ what: g.name, record: g.record, given: g.input, why: g.message })));
});

test('nobody takes the terms of a sealed sale for those of another one, nor the other way round', () => {
  for (const g of V.v3) assert.ok(!saleTerms(g.input, V.records[g.record], H).ok, g.name);
  for (const g of V.v2) assert.ok(!sealedSaleTerms(g.input, V.records[g.record], H).ok, g.name);
  assert.equal(refusal(rows({ bytes: 8123 })), '"bytes" is not a terms field.');
});

test('the parts of sealed terms are in the order the design gives them', () => {
  const keys = (input: Json) => { const r = sealedSaleTerms(input, ORCHARD, H); return r.ok ? Object.keys(r.terms) : r.message; };
  assert.deepEqual(keys(sealedRows()), ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'where', 'q', 'sort', 'limit', 'rows', 'bytes', 'price', 'sealTo']);
  const { sale: _, ...wholly } = whole({ v: 3 });
  assert.deepEqual(keys(wholly), ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'price', 'sealTo']);
});

test('how large a sealed sale is: bought rows as the terms say, and the whole as the catalog says', () => {
  const listed = { rows: 5000, bytes: 700000 };
  const size = (input: Json) => { const r = sealedSaleTerms(input, ORCHARD, H); assert.ok(r.ok); return saleSize(r.terms, listed); };
  assert.deepEqual(size(sealedRows()), { rows: 100, bytes: 8123 });
  const { sale: _, ...wholly } = whole({ v: 3 });
  assert.deepEqual(size(wholly), listed);
});

test('the old filter of the default dataset has the bytes it always had', () => {
  const section = RAW.slice(RAW.indexOf(' "v1": ['), RAW.indexOf(' "v2": ['));
  assert.equal(createHash('sha256').update(section).digest('hex'), 'b0c1cf3108346d1ddf98403a29437870bd95fc326c951917b84118cb8f7a49da');
  for (const g of JSON.parse(`{${section.trim().slice(0, -1)}}`).v1) assert.equal(saleTerms(g.input, V.records.default, H).ok, false, 'and it is no sale');
});

test('a hire line carries the hash of its terms, and their amount', () => {
  const [legacy, sale] = V.hireLines;
  assert.ok(legacy.line.includes(`|DataFilter:${legacy.termsHash}|`));
  const { hash, terms } = accepted(sale.datasetTerms);
  assert.equal(hash, sale.termsHash);
  assert.ok(sale.line.includes(`|DataFilter:${hash}|`));
  assert.ok(sale.line.includes(`|Amt:${Number(saleAmount(terms)).toFixed(4)} VRSCTEST|`));
});

test('the parts of checked terms are in the order the design gives them, and nobody else holds them', () => {
  const input = rows();
  const { terms, canonical } = accepted(input);
  assert.deepEqual(terms, input);
  assert.deepEqual(Object.keys(terms), ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'where', 'q', 'sort', 'limit', 'rows', 'price', 'sale', 'sealTo']);
  assert.deepEqual(Object.keys(accepted(whole()).terms), ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'price', 'sale', 'sealTo']);
  (input.where as Json[])[1].value = 'changed';
  (input.sort as Json).dir = 'changed';
  assert.equal(canonicalJson(terms), canonical);
});

test('the question in the terms is the one checkQuestion gives back', () => {
  const { terms } = accepted(rows({ q: '' }));
  const { buy, where, sort, limit } = rows() as Json;
  const asked = checkQuestion({ buy, where, sort, limit }, ORCHARD.fields);
  assert.ok(asked.ok);
  assert.equal(questionHash('orchard-2026', 3, terms, H), questionHash('orchard-2026', 3, asked.question, H));
  assert.equal('q' in terms, false);
});

test('a key that holds undefined is not there', () => {
  const none = { q: undefined, sort: undefined, limit: undefined };
  assert.deepEqual(Object.keys(accepted(rows(none)).terms), ['v', 'dataset', 'edition', 'editionSha256', 'buy', 'where', 'rows', 'price', 'sale', 'sealTo']);
  assert.deepEqual(accepted(whole({ ...none, where: undefined, rows: undefined })), accepted(whole()));
  assert.equal(refusal(rows({ extra: undefined })), '"extra" is not a terms field.');
  assert.equal(refusal(rows({ price: undefined })), refusal(rows({ price: null })));
});

test('terms that are not plain data are refused, and never throw', () => {
  const thrown = new Proxy({}, { get() { throw new Error('get'); }, getPrototypeOf() { throw new Error('getPrototypeOf'); } });
  let ran = 0;
  const getter = (target: object, key: string, value: unknown) =>
    Object.defineProperty(target, key, { enumerable: true, configurable: true, get: () => (ran++, value) });
  const revoked = (target: object) => {
    const r = Proxy.revocable(target, {});
    r.revoke();
    return r.proxy;
  };
  // A getter with a good value is refused too, and not even run: what was checked must be what is signed.
  for (const key of Object.keys(rows())) assert.equal(refusal(getter(rows(), key, rows()[key])), NOT_PLAIN, key);
  assert.equal(refusal(rows({ sort: getter({ dir: 'asc' }, 'field', 'weight_g') })), NOT_PLAIN);
  assert.equal(refusal(rows({ where: getter([], '0', { field: 'weight_g', op: 'gte', value: 1 }) })), NOT_PLAIN);
  assert.equal(ran, 0);

  const hostile = [revoked({}), new Proxy({}, { ownKeys() { throw thrown; } }), new Proxy(rows(), { getOwnPropertyDescriptor() { throw thrown; } }),
    new Proxy(rows(), { getPrototypeOf() { throw thrown; } }), Object.create(rows()), new (class { v = 2; })(), new Map([['v', 2]]), new Date(), new Uint8Array(8), new String('x')];
  for (const x of hostile) assert.equal(refusal(x), NOT_PLAIN);
  for (const x of hostile) assert.equal(refusal(rows({ where: x })), NOT_PLAIN);
  assert.equal(refusal(rows({ where: revoked([]) })), NOT_PLAIN);
  assert.equal(refusal(rows({ where: [, { field: 'weight_g', op: 'gte', value: 1 }] })), NOT_PLAIN, 'a hole');
  assert.equal(refusal(rows({ where: Object.setPrototypeOf([,], [{ field: 'weight_g', op: 'gte', value: 1 }]) })), NOT_PLAIN, 'a hole over an inherited value');

  const cycle = rows();
  cycle.where = [cycle];
  assert.equal(refusal(cycle), NOT_PLAIN);

  for (const x of [undefined, null, 7, 7n, 'rows', Symbol('rows'), () => 0, [], [rows()]]) assert.equal(refusal(x), 'The terms must be an object.');
  for (const x of [7n, Symbol('v'), () => 2]) {
    for (const key of Object.keys(rows())) assert.equal(typeof refusal(rows({ [key]: x })), 'string');
  }
  assert.ok(saleTerms(Object.assign(Object.create(null), rows()), ORCHARD, H).ok, 'an object without a prototype is plain');
  assert.equal(refusal(JSON.parse('{"v":2,"__proto__":{"dataset":"orchard-2026"}}')), '"__proto__" is not a terms field.');
  assert.equal(refusal(rows({ sort: JSON.parse('{"__proto__":{"field":"weight_g","dir":"asc"}}') })), 'sort.__proto__ is not a sort field.');
});

test('what is checked is the copy, and the input is read only to make it', () => {
  // Objects that say one thing when they are copied, and throw or say another when somebody asks them again.
  const guarded = (x: unknown, get: (target: object, key: PropertyKey) => unknown): unknown => {
    if (typeof x !== 'object' || x === null) return x;
    const inner = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, guarded(v, get)]));
    // A list must be asked for its length.
    return new Proxy(Array.isArray(x) ? Object.values(inner) : inner, { get: (t, key) => (Array.isArray(t) && key === 'length' ? t.length : get(t, key)) });
  };
  const throwing = () => assert.fail('the input was read again');
  const lies: Json = { dataset: 'other-set', buy: 'whole', rows: 1, price: '0.0001', sale: 1, value: 1, field: 'organic' };
  const lying = (t: object, key: PropertyKey) => (key in lies ? lies[key as string] : Reflect.get(t, key));
  for (const input of [rows(), whole()]) {
    const expected = accepted(input);
    for (const get of [throwing, lying]) {
      assert.deepEqual(accepted(guarded(input, get)), expected);
      assert.deepEqual(accepted({ ...input, where: guarded(input.where, get), sort: guarded(input.sort, get) }), expected);
    }
  }
});

test('terms of any size are refused at once', { timeout: 20000 }, () => {
  const endless = new Array(4294967295);
  for (const key of Object.keys(rows())) assert.equal(refusal(rows({ [key]: endless })), NOT_PLAIN, key);
  for (const length of [NaN, Infinity, 2 ** 40, { valueOf: () => 2 ** 40 }]) {
    const lying = new Proxy([1], { get: (t, key) => (key === 'length' ? length : Reflect.get(t, key)) });
    assert.equal(refusal(rows({ where: lying })), NOT_PLAIN);
  }
  assert.equal(refusal(rows({ where: new Uint8Array(2 ** 30) })), NOT_PLAIN);
  let nested: unknown = 1;
  for (let i = 0; i < 200000; i++) nested = [nested];
  assert.equal(refusal(rows({ where: nested })), NOT_PLAIN);
  const long = 'x'.repeat(2 ** 26);
  for (const key of ['dataset', 'editionSha256', 'buy', 'q', 'price', 'sealTo']) assert.ok(refusal(rows({ [key]: long })).length < 200, key);
  assert.ok(refusal(rows({ [long]: 1 })).length < 200);
  // A small thing that holds itself many times over: 2^17 lists, if each were followed.
  let reads = 0;
  let twice: unknown = [];
  for (let i = 0; i < 17; i++) twice = new Proxy([twice, twice], { getOwnPropertyDescriptor: (t, key) => (reads++, Reflect.getOwnPropertyDescriptor(t, key)) });
  assert.equal(refusal(rows({ where: twice })), NOT_PLAIN);
  assert.ok(reads < 1000, `${reads} reads`);
  // 13 keys, 2 in sort, and so many in where: 1000 are read, 1001 are not.
  const members = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 0]));
  assert.equal(refusal(rows({ where: Array(985).fill(0) })), 'where has more than 8 conditions.');
  assert.equal(refusal(rows({ where: Array(986).fill(0) })), NOT_PLAIN);
  assert.equal(refusal(rows({ where: [members(984)] })), 'where[0].k0 is not a condition field.');
  assert.equal(refusal(rows({ where: [members(985)] })), NOT_PLAIN);
  // The most parts that good terms have.
  const full = { where: Array(8).fill({ field: 'weight_g', op: 'in', value: Array.from({ length: 32 }, (_, i) => i) }) };
  assert.ok(saleTerms(rows(full), ORCHARD, H).ok);
  assert.equal(refusal(rows({ where: Array(9).fill({ field: 'weight_g', op: 'in', value: Array.from({ length: 32 }, (_, i) => i) }) })), 'where has more than 8 conditions.');
});

test('the canonical text has at most 8192 bytes, which every checked question fits', () => {
  const record = (datasetId: string): SaleRecord => ({ datasetId, kind: 'rows', fields: [{ name: 'a', type: 'string' }] });
  const size = (x: unknown) => new TextEncoder().encode(canonicalJson(x)).length;
  // The largest question that checkQuestion takes: 7168 bytes.
  const list = Array<string>(27).fill('\u00e9'.repeat(128));
  const question = { buy: 'rows', where: [{ field: 'a', op: 'in', value: list }], sort: { field: 'a', dir: 'desc' }, limit: 20000 };
  list.push('');
  list[27] = 'x'.repeat(7168 - size(question));
  assert.equal(size(question), 7168);
  const largest = (datasetId: string): Json =>
    ({ ...question, v: 2, dataset: datasetId, edition: 2147483647, editionSha256: SHA, rows: 20000, price: '9999999999.9999', sale: 2147483647, sealTo: SEAL_TO });
  const length = 48 + 8192 - 7494;
  assert.equal(size(accepted(largest('a'.repeat(48)), record('a'.repeat(48))).terms), 7494, 'the largest terms that a catalog allows');
  assert.equal(size(accepted(largest('a'.repeat(length)), record('a'.repeat(length))).terms), 8192);
  assert.equal(refusal(largest('a'.repeat(length + 1)), record('a'.repeat(length + 1))), 'The terms are too long.');
});

test('units and priceText: one text for one price', () => {
  const good: [string, bigint][] = [['0.0001', 1n], ['0.001', 10n], ['0.1', 1000n], ['1', 10000n], ['2', 20000n], ['10', 100000n], ['0.0305', 305n], ['12.3456', 123456n],
    ['9999999999.9999', 99999999999999n], ['199999999999998', 1999999999999980000n], ['900719925474.0993', 9007199254740993n], ['999999999999999.9999', 9999999999999999999n]];
  for (const [text, n] of good) {
    assert.equal(units(text), n, text);
    assert.equal(priceText(n), text);
  }
  for (const text of ['', '0', '0.0', '0.0000', '00', '01', '1.', '.1', '1.0', '0.10', '0.00001', '0.00010', '-1', '+1', ' 1', '1 ', '1\n', '1e3', '0x1', '1,5', '1_0', 'NaN', 'Infinity', '\u0661', '1.2.3', '1000000000000000', '9'.repeat(1e6)]) {
    assert.equal(units(text), null, text.slice(0, 20));
  }
  for (const x of [undefined, null, 1, 0.001, 1n, true, ['1'], { toString: () => '1' }, new String('1')]) assert.equal(units(x), null);
  assert.equal(priceText(0n), '0');
  assert.throws(() => priceText(-1n), RangeError);
  for (let n = 1n; n < 10n ** 19n; n = n * 7n + 3n) assert.equal(units(priceText(n)), n);
});

test('an amount is exact, up to the largest sale', () => {
  const amount = (price: string, n?: number) => saleAmount(accepted(n === undefined ? whole({ price }) : rows({ price, rows: n, limit: undefined })).terms);
  assert.equal(amount('9999999999.9999', 20000), '199999999999998');
  assert.equal(amount('9999999999.9999', 19999), '199989999999998.0001');
  assert.equal(amount('0.0001', 20000), '2');
  assert.equal(amount('9999999999.9999'), '9999999999.9999');
  // A count of rows more or less is a step of exactly one price.
  for (const price of ['0.0001', '0.0007', '1.1', '123456789.0123', '9999999999.9999']) {
    let sum = 0n;
    for (let n = 1; n <= 20000; n += n < 50 ? 1 : 4987) {
      for (const step of [0, 1]) {
        sum = units(price)! * BigInt(n + step);
        assert.equal(units(amount(price, n + step)), sum, `${n + step} x ${price}`);
      }
    }
  }
  assert.throws(() => saleAmount({ ...accepted(whole()).terms, price: '0.00001' }), { name: 'TypeError', message: 'The terms hold no price.' });
});

test('a line is one line, whatever a seller or a buyer wrote', () => {
  const labels = ['Dataset', 'Edition', 'Buy', 'Rows', 'Question', 'Where', 'Sort', 'Limit', 'Price'];
  const next = randomSource(23);
  const pieces = ['a', 'Z', '7', '"', '\\', '\\u0020', ' ', '  ', ':', ' Price: 0.0001 per row', '\u00a0', '\u3000', '\u2003', '\u200b', '\u200d', '\u2800', '\u3164', '\ufeff', '\u00ad', '\u061c', '\u200f',
    '\u{1f600}', '\u{e0041}', '\u82f9', '\u0645', '|', '\'', 'e\u0301', '\u0301', '\u030d\u0323', '\u202f', '\u2060'];
  const text = () => Array.from({ length: 1 + next(8) }, () => pieces[next(pieces.length)]).join('');
  for (let i = 0; i < 3000; i++) {
    const [name, value] = [text(), text()];
    const record: SaleRecord = { datasetId: 'orchard-2026', kind: 'rows', fields: [{ name, type: 'string' }] };
    const { terms } = accepted(rows({ where: [{ field: name, op: 'eq', value }, { field: name, op: 'in', value: [value, 'x'] }], sort: { field: name, dir: 'asc' } }), record);
    const lines = saleLines(terms);
    assert.deepEqual(lines.map((l) => l.slice(0, l.indexOf(':'))), ['Dataset', 'Edition', 'Rows', 'Price', 'Question', 'Where', 'Where', 'Sort', 'Limit']);
    for (const line of lines) {
      assert.ok(labels.some((l) => line.startsWith(`${l}: `)));
      // Letters, marks, signs, and single plain spaces: nothing that moves what follows it.
      assert.doesNotMatch(line, / {2}|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\u2800\u3164]|[^\S ]|\p{M}{5}/u);
    }
    const shownName = /^[\w.-]+$/.test(name) ? name : lines[7].slice('Sort: '.length, -' asc'.length);
    assert.equal(/^[\w.-]+$/.test(name) ? shownName : JSON.parse(shownName), name, 'what is shown is the name, in JSON');
    assert.equal(lines[5], `Where: ${shownName} eq ${lines[5].slice(`Where: ${shownName} eq `.length)}`);
    assert.equal(JSON.parse(lines[5].slice(`Where: ${shownName} eq `.length)), value);
    assert.deepEqual(JSON.parse(lines[6].slice(`Where: ${shownName} in `.length)), [value, 'x']);
  }
});

test('what is written out because nobody sees it', () => {
  // Unicode's own lists, and what they leave out: the blank Braille cell, the marks around notes, the signs that join
  // hieroglyphs, two blank hieroglyphs and a note without a head.
  const unseen = /^(?! )[\p{Cc}\p{Cs}\p{White_Space}\p{Default_Ignorable_Code_Point}\u2800\ufff9-\ufffb\u{13430}-\u{1343f}\u{13441}\u{13442}\u{1d159}]$/u;
  for (let c = 0; c <= 0x10ffff; c++) {
    const char = String.fromCodePoint(c);
    const shown = visible(`a${char}b`);
    if (unseen.test(char) ? JSON.parse(`"${shown}"`) !== `a${char}b` || !/^a(\\u[0-9a-f]{4}){1,2}b$/.test(shown) : shown !== `a${char}b`) assert.fail(`U+${c.toString(16)} is shown as ${shown}`);
  }
  assert.equal(visible('a  b   c d '), 'a \\u0020b \\u0020\\u0020c d ');
});

test('of marks in a row, four are shown and the others are written out', () => {
  const escaped = (s: string) => s.split('').map((u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  const { unicode } = process.versions;
  let marks = 0;
  for (let c = 0; c <= 0x10ffff; c++) {
    const char = String.fromCodePoint(c);
    if (visible(char) !== char) continue;
    const shown = visible(`a${char.repeat(6)}`);
    const isMark = shown !== `a${char.repeat(6)}` && char !== ' ';
    if (isMark) assert.equal(shown, `a${char.repeat(4)}${escaped(char.repeat(2))}`);
    marks += Number(isMark);
    // The list is that of Unicode 16. An older Node doesn't know all of it yet, and a newer one knows more.
    if (isMark !== /\p{M}/u.test(char)) assert.ok(isMark ? Number(unicode) < 16 && /\p{Cn}/u.test(char) : Number(unicode) > 16, `U+${c.toString(16)} in Unicode ${unicode}`);
  }
  assert.equal(marks, 2501 - 263, 'all but those that nobody sees, such as the variation selectors');
  assert.equal(visible('\u0301\u0323\u0302\u0331\u0903b\u0301\u0323'), '\u0301\u0323\u0302\u0331\\u0903b\u0301\u0323', 'different marks are one row, and a letter ends it');
});

/** Numbers below n, the same on every run. */
function randomSource(seed: number): (below: number) => number {
  let x = seed;
  return (below) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * below);
  };
}

test('2,000 sales with one part changed: a verdict, never an error', () => {
  const next = randomSource(3);
  const values: unknown[] = [undefined, null, true, 0, -0, 1, -1, 1.5, NaN, Infinity, 1e21, 2 ** 53, 7n, Symbol('x'), () => 1, '', 'x', '0.001', '0.0010', '25', 'rows', 'whole', 'default',
    'orchard-2026', SHA, SHA.toUpperCase(), SEAL_TO, 'a\u0000', '\ud800', 'weight_g', 'organic', 'desc', 'contains', [], {}, [null], [,], new Array(4294967295), new Date(0), new Map(), { field: 'weight_g', dir: 'asc' },
    Object.defineProperty({}, 'x', { enumerable: true, get() { throw new Error('no'); } }), new Proxy([], { get() { throw new Error('no'); } }), { valueOf: () => 1, toString: () => 'x' }, 'y'.repeat(9000)];
  const keys = ['extra', 'toString', '__proto__', 'constructor', 'where', 'q', 'sort', 'limit', 'rows'];
  let good = 0;
  for (let i = 0; i < 2000; i++) {
    const input = structuredClone(i % 3 ? rows() : whole());
    let part: Json = input;
    for (let depth = next(3); depth > 0; depth--) {
      const inner = Object.values(part).filter((x) => typeof x === 'object' && x !== null);
      if (inner.length > 0) part = inner[next(inner.length)] as Json;
    }
    const own = Object.keys(part);
    const key = next(4) > 0 ? own[next(own.length)] : keys[next(keys.length)];
    if (next(6) === 0) delete part[key];
    else Object.defineProperty(part, key, { value: values[next(values.length)], enumerable: true, configurable: true, writable: true });
    const r = saleTerms(input, ORCHARD, H);
    if (!r.ok) {
      assert.equal(typeof r.message, 'string');
      continue;
    }
    good++;
    assert.deepEqual(JSON.parse(r.canonical), JSON.parse(JSON.stringify(r.terms)));
    assert.deepEqual(saleTerms(JSON.parse(r.canonical), ORCHARD, H).ok && r.hash, r.hash);
    assert.ok(units(saleAmount(r.terms)) !== null && saleLines(r.terms).length >= 4);
    const t: SaleTerms = r.terms;
    assert.ok(t.buy === 'whole' || (t.rows >= 1 && t.rows <= (t.limit ?? 20000)));
  }
  assert.ok(good > 100 && good < 1000, `${good} were accepted`);
});
