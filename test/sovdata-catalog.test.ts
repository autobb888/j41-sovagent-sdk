/**
 * The catalog record. The vectors come from test/fixtures/make-dataset-catalog-vectors.js, where each verdict and its
 * reason are written by hand; the backend and the dispatcher run the same file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseContractTerms } from '../src/contracts/terms';
import { CATALOG_MAX_BYTES, MEDIA_TYPES, validateCatalog, type CatalogDataset } from '../src/sovdata/index';
import { visible } from '../src/sovdata/values';

type Json = Record<string, unknown>;
interface Vector {
  name: string;
  bytesB64?: string;
  gen?: { kind: 'datasets'; count: number; template: Json } | { kind: 'pad'; size: number; template: Json };
  sha256?: string;
  expect: { ok: true; count: number; hash: string } | { ok: false; code: string; detail: string };
}
const VECTORS: Vector[] = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'dataset-catalog-vectors.json'), 'utf8'));

const hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const DEPS = { sha256: (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest()), parseContractTerms };
const utf8 = (s: string) => new TextEncoder().encode(s);
const catalog = (datasets: unknown[]) => utf8(JSON.stringify({ v: 1, datasets }));
const file = (...datasets: unknown[]) => catalog(datasets);
const check = (bytes: unknown) => validateCatalog(bytes as Uint8Array, DEPS);
const refusal = (bytes: unknown) => {
  const r = check(bytes);
  assert.ok(!r.ok, 'the catalog was accepted');
  assert.deepEqual(Object.keys(r), ['ok', 'code', 'detail']);
  return `${r.code}: ${r.detail}`;
};

const SHA = 'ab'.repeat(32);
const TERMS = { modes: ['per_request'], unit: 'query', unitPrice: '0.001', capacity: { maxContracts: 10, maxConcurrent: 5 } };
const rows = (over: Json = {}): Json => ({
  datasetId: 'na-movies-2021',
  title: 'Movies of 2021',
  description: 'Every movie,\none a row.',
  kind: 'rows',
  rows: 1200,
  bytes: 48000,
  fields: [{ name: 'rank', type: 'number' }, { name: 'genre', type: 'enum', values: ['drama', 'comedy'] }],
  pricing: { currency: 'VRSC', amount: '0.001' },
  wholePrice: { currency: 'VRSC', amount: '25' },
  edition: { number: 3, date: '2026-12-16', sha256: SHA, rowsRoot: SHA },
  contractTerms: TERMS,
  status: 'active',
  ...over,
});
const book = (over: Json = {}): Json => ({
  datasetId: 'field-guide',
  title: 'A field guide',
  description: '',
  kind: 'file',
  rows: 0,
  bytes: 3000000,
  fields: [],
  wholePrice: { currency: 'VRSC', amount: '25' },
  edition: { number: 1, date: '2026-12-16', sha256: SHA },
  fileName: 'field-guide.pdf',
  mediaType: 'application/pdf',
  status: 'active',
  ...over,
});

/** The bytes of a vector, or those its recipe makes. */
function bytesOf(v: Vector): Uint8Array {
  if (!v.gen) return new Uint8Array(Buffer.from(v.bytesB64!, 'base64'));
  const { gen } = v;
  let bytes = catalog(gen.kind === 'pad' ? [gen.template] : Array.from({ length: gen.count }, (_, i) => ({ ...gen.template, datasetId: `d-${i}` })));
  if (gen.kind === 'pad') bytes = utf8(new TextDecoder().decode(bytes).padEnd(gen.size));
  assert.equal(hex(bytes), v.sha256, `${v.name}: the recipe makes other bytes`);
  return bytes;
}

test('every catalog of the vectors gets its verdict, for its reason', () => {
  assert.equal(VECTORS.length, 307);
  for (const v of VECTORS) {
    const bytes = bytesOf(v);
    const r = check(bytes);
    if (v.expect.ok) {
      assert.ok(r.ok, `${v.name}: ${JSON.stringify(r)}`);
      assert.deepEqual([r.datasets.length, r.hash], [v.expect.count, v.expect.hash], v.name);
    } else {
      assert.ok(!r.ok, `${v.name} was accepted`);
      assert.equal(r.code, v.expect.code, v.name);
      assert.ok(r.detail.includes(v.expect.detail), `${v.name}: ${r.detail}`);
    }
  }
});

test('an accepted catalog comes back as it was written, with the hash of its bytes', () => {
  const bytes = file(rows(), book());
  assert.deepEqual(check(bytes), { ok: true, hash: hex(bytes), datasets: [rows(), book()] });
  const datasets: CatalogDataset[] = (check(Buffer.from(bytes)) as { datasets: CatalogDataset[] }).datasets;
  assert.equal(datasets[0].edition.number, 3, 'a Buffer is bytes too');
});

test('the form before editions is refused, whichever part is missing', () => {
  for (const key of Object.keys(rows())) {
    const { [key]: _gone, ...rest } = rows();
    const optional = ['pricing', 'wholePrice', 'contractTerms'].includes(key);
    assert.equal(check(file(rest)).ok, optional, key);
  }
  for (const key of Object.keys(book())) {
    const { [key]: _gone, ...rest } = book();
    assert.equal(check(file(rest)).ok, false, key);
  }
});

test('the media types of a file are six, and none of them runs', () => {
  assert.deepEqual([...MEDIA_TYPES].sort(), ['application/epub+zip', 'application/json', 'application/pdf', 'text/csv', 'text/markdown', 'text/plain']);
  const endings = ['pdf', 'epub', 'txt', 'md', 'csv', 'json'];
  for (const [i, mediaType] of MEDIA_TYPES.entries()) {
    for (const [k, end] of endings.entries()) assert.equal(check(file(book({ mediaType, fileName: `a.${end}` }))).ok, i === k, `${mediaType} as .${end}`);
  }
});

test('which characters a title, a description, a file name and a currency may hold', () => {
  const between = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const unsafe = new Set([...between(0, 0x1f), ...between(0x7f, 0x9f), ...between(0x2028, 0x202e), ...between(0x2066, 0x2069), ...between(0xd800, 0xdfff)]);
  const textRule = (c: number) => !unsafe.has(c);
  const descriptionRule = (c: number) => textRule(c) || [0x09, 0x0a, 0x0d].includes(c);
  // A file name and a currency hold only what a reader sees.
  const seenRule = (c: number) => visible(String.fromCodePoint(c)) === String.fromCodePoint(c);
  const nameRule = (c: number) => seenRule(c) && !'/\\:*?"<>|'.includes(String.fromCodePoint(c));
  for (const c of [...between(0, 0x700), ...between(0x1fff, 0x2100), 0xd7ff, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000, 0xffff, 0x10000, 0x10ffff]) {
    const text = `a${String.fromCodePoint(c)}b`;
    const ok = (over: Json) => check(file(book(over))).ok;
    const name = `U+${c.toString(16)}`;
    assert.equal(ok({ title: text }), textRule(c), `${name} in a title`);
    assert.equal(ok({ description: text }), descriptionRule(c), `${name} in a description`);
    assert.equal(ok({ fileName: `${text}.pdf` }), nameRule(c), `${name} in a file name`);
    assert.equal(ok({ wholePrice: { currency: text, amount: '1' } }), seenRule(c), `${name} in a currency`);
  }
});

test('anything but bytes is refused, and so are bytes nobody can read', () => {
  const thrown = { get() { throw new Error('get'); }, getPrototypeOf() { throw new Error('getPrototypeOf'); } };
  for (const x of [undefined, null, 7, '{"v":1,"datasets":[]}', [], {}, utf8('{}').buffer, new Uint16Array(4), new Proxy(new Uint8Array(4), {}), new Proxy({}, thrown)]) {
    assert.match(refusal(x), /^NOT_JSON: the catalog is not (bytes|UTF-8)$/);
  }
  for (const text of ['', ' ', 'null', '7', '"a"', '[]', 'true']) assert.match(refusal(utf8(text)), /^NOT_JSON: the catalog is not (JSON|a JSON object)$/, text);
});

test('a hostile catalog costs no more than its size', { timeout: 20000 }, () => {
  const size = CATALOG_MAX_BYTES - 1000;
  const nested = (n: number) => `${'['.repeat(n)}${']'.repeat(n)}`;
  const objects = (n: number) => `${'{"a":'.repeat(n)}1${'}'.repeat(n)}`;
  const withTerms = (more: string) => new TextDecoder().decode(file(rows({ contractTerms: { ...TERMS, more: 0 } }))).replace('"more":0', `"more":${more}`);
  const deep = 'NOT_JSON: the catalog is nested too deeply';
  assert.equal(refusal(utf8(nested(size / 2))), 'NOT_JSON: the catalog is not a JSON object');
  assert.equal(refusal(utf8(objects(size / 6))), deep);
  assert.equal(refusal(utf8(withTerms(nested(size / 2)))), deep);
  assert.ok(check(utf8(withTerms(`[${'0,'.repeat(size / 2)}0]`))).ok, 'long, and not deep');

  const long = 'x'.repeat(size);
  for (const key of ['datasetId', 'title', 'description', 'kind', 'status']) assert.ok(refusal(file(rows({ [key]: long }))).length < 300, key);
  for (const key of ['fileName', 'mediaType']) assert.ok(refusal(file(book({ [key]: long }))).length < 300, key);
  assert.ok(refusal(file(rows({ [long]: 1 }))).length < 300, 'a key of 1 MB');
  assert.ok(refusal(file(rows({ pricing: { currency: 'VRSC', amount: '1'.repeat(size) } }))).length < 300);
  assert.match(refusal(catalog(Array(200000).fill(null))), /^TOO_MANY/);
  assert.match(refusal(file(rows({ fields: Array(200000).fill(null) }))), /fields must be a list of at most 32/);
  assert.match(refusal(file(rows({ fields: [{ name: 'c', type: 'enum', values: Array(200000).fill(null) }] }))), /enum values must be a list of at most 64/);
});

test('a catalog that is too large is not read at all', () => {
  const decode = TextDecoder.prototype.decode;
  TextDecoder.prototype.decode = () => assert.fail('it was decoded');
  try {
    const none = { sha256: () => assert.fail('it was hashed'), parseContractTerms: () => assert.fail('it was parsed') };
    const r = validateCatalog(new Uint8Array(CATALOG_MAX_BYTES + 1), none);
    assert.ok(!r.ok && r.code === 'TOO_LARGE');
  } finally {
    TextDecoder.prototype.decode = decode;
  }
});

test('the verdict on a nested catalog is the same from deep inside a program', () => {
  const text = new TextDecoder().decode(file(rows({ contractTerms: { ...TERMS, more: 0 } })));
  const nested = (n: number) => utf8(text.replace('"more":0', `"more":${'['.repeat(n)}${']'.repeat(n)}`));
  const under = (calls: number, bytes: Uint8Array): boolean => (calls === 0 ? check(bytes).ok : under(calls - 1, bytes));
  for (const n of [28, 29, 1000, 3000]) for (const calls of [0, 4000]) assert.equal(under(calls, nested(n)), n <= 28, `${n} deep, ${calls} calls`);
});

test('the contract terms are read as the terms of data', () => {
  const asked: unknown[] = [];
  const deps = { ...DEPS, parseContractTerms: (raw: unknown, kind: string) => (asked.push(raw, kind), null) };
  const r = validateCatalog(file(rows()), deps);
  assert.ok(!r.ok && r.detail === 'datasets[0] contractTerms do not parse');
  assert.deepEqual(asked, [TERMS, 'data']);
});

/** Numbers below n, the same on every run. */
function randomSource(seed: number): (below: number) => number {
  let x = seed;
  return (below) => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return Math.floor((x / 2 ** 32) * below);
  };
}

test('2,000 records with one part changed: a verdict, never an error', () => {
  const next = randomSource(3);
  const values: unknown[] = [null, true, 0, -0, 1, -1, 1.5, 1e21, 2 ** 53, 2147483648, '', 'x', '0', '0.001', '0.0010', 'rows', 'file', 'default', '2026-02-30', SHA, SHA.toUpperCase(),
    'a\u0000', '\ud800', '\u202e', '.x', 'a/b', 'text/html', 'application/pdf', [], {}, [null], [[]], TERMS, { currency: 'VRSC', amount: '1' }, { currency: 'USD', amount: '1' }, 'y'.repeat(2000)];
  const keys = ['extra', 'toString', 'hasOwnProperty', 'fileName', 'mediaType', 'rowsRoot', 'values', '__proto__', 'constructor'];
  let accepted = 0;
  for (let i = 0; i < 2000; i++) {
    const record = JSON.parse(JSON.stringify(i % 2 ? rows() : book()));
    let part: Json = record;
    for (let depth = next(4); depth > 0; depth--) {
      const inner = Object.values(part).filter((x) => typeof x === 'object' && x !== null);
      if (inner.length > 0) part = inner[next(inner.length)] as Json;
    }
    const own = Object.keys(part);
    const key = next(4) > 0 && own.length > 0 ? own[next(own.length)] : keys[next(keys.length)];
    if (next(6) === 0) delete part[key];
    else Object.defineProperty(part, key, { value: values[next(values.length)], enumerable: true, configurable: true, writable: true });
    const bytes = file(record);
    const r = check(bytes);
    if (!r.ok) {
      assert.ok(['BAD_RECORD', 'NOT_JSON'].includes(r.code) && r.detail.length < 300, r.detail);
      continue;
    }
    accepted++;
    const [d] = r.datasets;
    assert.deepEqual(d, JSON.parse(new TextDecoder().decode(bytes)).datasets[0]);
    assert.ok(d.pricing || d.wholePrice);
    assert.ok(d.kind === 'rows' ? !d.fileName && !d.mediaType : d.fileName && d.mediaType && d.wholePrice && d.fields.length === 0);
  }
  assert.ok(accepted > 100 && accepted < 1000, `${accepted} were accepted`);
});

test('a catalog with a few bytes changed: a verdict, never an error', () => {
  const next = randomSource(11);
  const good = file(rows(), book());
  for (let i = 0; i < 5000; i++) {
    const bytes = good.slice(0, next(20) === 0 ? next(good.length) : good.length);
    for (let k = next(4); k >= 0; k--) bytes[next(bytes.length)] = next(256);
    const r = check(bytes);
    if (r.ok) assert.equal(r.hash, hex(bytes));
    else assert.equal(typeof r.detail, 'string');
  }
});
