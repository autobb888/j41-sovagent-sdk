/**
 * Version 2 of the catalog: it can list skill packages, and a reader passes over what it doesn't know and says so. Version 1 reads
 * as it always did, and knows no package.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseContractTerms } from '../src/contracts/terms';
import { CATALOG_MAX_BYTES, LICENCE_MAX, PACKAGE_MAX_BYTES, checkContent, saleLines, saleTerms, validateCatalog, type CatalogDeps, type SaleTerms } from '../src/sovdata/index';
import { checkNeeds, LIMITS } from '../src/sovskills/index';
import { readFileSync } from 'node:fs';
import path from 'node:path';

type Json = Record<string, unknown>;
const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const DEPS: CatalogDeps = { sha256, parseContractTerms, checkNeeds };
const catalog = (v: unknown, datasets: unknown[], more: Json = {}) => new TextEncoder().encode(JSON.stringify({ v, datasets, ...more }));
const check = (bytes: Uint8Array, deps = DEPS) => validateCatalog(bytes, deps);
const refusal = (record: Json, v: unknown = 2) => {
  const r = check(catalog(v, [record]));
  return r.ok ? 'accepted' : `${r.code}: ${r.detail}`;
};

const SHA = 'ab'.repeat(32);
const NEEDS = { programs: ['python3'], websites: ['api.example.com'], folders: [], keys: ['EXAMPLE_API_KEY'] };
const skill = (over: Json = {}): Json => ({
  datasetId: 'tidy-notes',
  title: 'Tidy notes',
  description: 'Puts notes\nin order.',
  kind: 'package',
  rows: 0,
  bytes: 48000,
  fields: [],
  wholePrice: { currency: 'VRSCTEST', amount: '1.5' },
  edition: { number: 3, date: '2026-12-16', sha256: SHA },
  fileName: 'tidy-notes.zip',
  mediaType: 'application/zip',
  format: 'skill-md',
  licence: 'MIT',
  needs: NEEDS,
  filesSha256: 'cd'.repeat(32),
  status: 'active',
  ...over,
});
const { wholePrice: _price, ...unpriced } = skill();
const free = (over: Json = {}): Json => ({ ...unpriced, free: true, ...over });
const rows = (over: Json = {}): Json => ({
  datasetId: 'movies', title: 'Movies', description: '', kind: 'rows', rows: 2, bytes: 40, fields: [{ name: 'rank', type: 'number' }],
  pricing: { currency: 'VRSCTEST', amount: '0.001' }, edition: { number: 1, date: '2026-12-16', sha256: SHA, rowsRoot: SHA }, status: 'active', ...over,
});
const book = (over: Json = {}): Json => ({
  datasetId: 'guide', title: 'A guide', description: '', kind: 'file', rows: 0, bytes: 3000, fields: [], wholePrice: { currency: 'VRSCTEST', amount: '25' },
  edition: { number: 1, date: '2026-12-16', sha256: SHA }, fileName: 'guide.pdf', mediaType: 'application/pdf', status: 'active', ...over,
});

test('a catalog of version 2 lists packages, sold or free, beside data', () => {
  const all = [skill(), free({ datasetId: 'free-one' }), rows(), book()];
  const bytes = catalog(2, all);
  assert.deepEqual(check(bytes), { ok: true, hash: hex(bytes), datasets: all });
  assert.deepEqual(check(catalog(2, [])), { ok: true, hash: hex(catalog(2, [])), datasets: [] });
});

test('version 1 reads as before, and a package in it is refused', () => {
  const bytes = catalog(1, [rows(), book()]);
  assert.deepEqual(check(bytes), { ok: true, hash: hex(bytes), datasets: [rows(), book()] });
  assert.match(refusal(skill(), 1), /^BAD_RECORD: datasets\[0\] has an unknown key "format"$/);
  assert.match(refusal(book({ kind: 'package' }), 1), /^BAD_RECORD: datasets\[0\] kind must be rows or file$/);
  assert.match(refusal(book({ licence: 'MIT' }), 1), /unknown key "licence"/, 'nothing is passed over in version 1');
  for (const v of [0, 3, '2', null, [2]]) assert.match(refusal(rows(), v), /^BAD_VERSION: the catalog version must be 1 or 2$/);
});

test('what every package has, and what none has', () => {
  for (const key of Object.keys(skill())) {
    const { [key]: _gone, ...rest } = skill();
    assert.match(refusal(rest), /^BAD_RECORD/, `without ${key}`);
  }
  const bad: [string, Json, RegExp][] = [
    ['a price for a row', skill({ pricing: { currency: 'VRSCTEST', amount: '1' } }), /a package has no pricing/],
    ['standing access', skill({ contractTerms: {} }), /a package has no contractTerms/],
    ['a root of rows', skill({ edition: { number: 1, date: '2026-12-16', sha256: SHA, rowsRoot: SHA } }), /a package has no rowsRoot/],
    ['rows', skill({ rows: 1 }), /a package has 0 rows and no fields/],
    ['fields', skill({ fields: [{ name: 'a', type: 'string' }] }), /a package has 0 rows and no fields/],
    ['free and a price', skill({ free: true }), /a package has a wholePrice or "free": true, one of the two/],
    ['neither', unpriced, /one of the two/],
    ['free: false', skill({ free: false }), /free is true, or isn't there/],
    ['nothing in it', free({ bytes: 0 }), /a package has 1 to 20971520 bytes/],
    ['too much in it', skill({ bytes: PACKAGE_MAX_BYTES + 1 }), /a package has 1 to 20971520 bytes/],
    ['another file', skill({ fileName: 'tidy.exe' }), /fileName must end in \.zip/],
    ['another type', skill({ mediaType: 'application/pdf', fileName: 'a.pdf' }), /mediaType must be application\/zip/],
    ['a path', skill({ fileName: '../a.zip' }), /fileName must not start with a dot/],
    ['a format with a space', skill({ format: 'skill md' }), /format must be one word/],
    ['a format in capitals', skill({ format: 'SKILL' }), /format must be one word/],
    ['a long format', skill({ format: 'a'.repeat(33) }), /format must be one word/],
    ['no licence', skill({ licence: '' }), /licence must be 1 to 200 characters/],
    ['a long licence', skill({ licence: 'x'.repeat(LICENCE_MAX + 1) }), /licence must be 1 to 200 characters/],
    ['a licence that turns around', skill({ licence: 'MIT \u202e' }), /licence must not have/],
    ['no list of files', skill({ filesSha256: 'AB' }), /filesSha256 must be 64 lower-case hex digits/],
    ['needs that nobody can read', skill({ needs: { ...NEEDS, websites: ['http://x'] } }), /needs: Websites/],
    ['needs with a list missing', skill({ needs: { programs: [] } }), /needs: .*the list is missing/],
    ['no needs', skill({ needs: null }), /needs: What a skill needs is said in four lists/],
  ];
  for (const [what, record, why] of bad) assert.match(refusal(record), why, what);
  assert.equal(refusal(skill({ bytes: PACKAGE_MAX_BYTES, licence: 'x'.repeat(LICENCE_MAX), format: 'another-format2' })), 'accepted');
  assert.match(refusal(skill({ datasetId: 'default' })), /reserved/);
  const twice = check(catalog(2, [skill(), rows({ datasetId: 'tidy-notes' })]));
  assert.ok(!twice.ok && twice.code === 'DUPLICATE_ID');
});

test('version 2 passes over a kind and a key that this program does not know, and names them', () => {
  const later = { datasetId: 'x', kind: 'plugin', somethingNew: [1, 2] };
  const r = check(catalog(2, [rows({ source: 'https://example.com' }), later, skill({ examples: 3, "a\u202eb": 1 })], { note: 'hello' }));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.datasets.map((d) => d.datasetId), ['movies', 'tidy-notes']);
  assert.deepEqual(r.passedOver, ['"note" in the catalog', '"source" in datasets[0]', 'datasets[1], a "plugin"', '"examples" in datasets[2]', '"a\\u202eb" in datasets[2]']);
  // What only a package has says nothing about data.
  const free = check(catalog(2, [rows({ free: true })]));
  assert.ok(free.ok && free.passedOver?.join() === '"free" in datasets[0]');
  for (const kind of [undefined, null, 7, '', 'Plug in', 'x'.repeat(40)]) assert.match(refusal({ datasetId: 'x', kind }), /kind must be one word/, String(kind));
  for (const entry of [null, 'rows', []]) assert.match(refusal(entry as never), /datasets\[0\] is not an object/);
  // The parts inside a record are as strict as ever.
  assert.match(refusal(rows({ edition: { number: 1, date: '2026-12-16', sha256: SHA, rowsRoot: SHA, more: 1 } })), /edition has an unknown key "more"/);
  // An id that stands twice is one too many, whoever can read its entry.
  assert.match(((r2) => (r2.ok ? 'accepted' : r2.code))(check(catalog(2, [rows(), { ...later, datasetId: 'movies' }]))), /^DUPLICATE_ID$/);
  const many = check(catalog(2, [rows(Object.fromEntries(Array.from({ length: 30000 }, (_, i) => [`k${i}`, 0])))]));
  assert.ok(many.ok && many.passedOver?.length === 51 && many.passedOver[50] === 'and 29950 more', JSON.stringify(many).slice(0, 300));
});

test('a program that brings no reader for the needs refuses a package, and never takes one unread', () => {
  const { checkNeeds: _none, ...without } = DEPS;
  const r = check(catalog(2, [skill()]), without);
  assert.ok(!r.ok && r.code === 'BAD_RECORD' && /this program doesn't read packages/.test(r.detail));
  assert.ok(check(catalog(2, [rows()]), without).ok);
});

test('the limits are the ones in the rules and in the reader of packages', () => {
  const rules = JSON.parse(readFileSync(path.join(__dirname, '..', 'rules', 'defaults.json'), 'utf8')).junction41;
  assert.equal(PACKAGE_MAX_BYTES, rules['skill-packed'].value * 1024 * 1024);
  assert.equal(PACKAGE_MAX_BYTES, LIMITS.packedBytes);
  assert.equal(LICENCE_MAX, rules['skill-licence'].value);
  assert.ok(PACKAGE_MAX_BYTES > CATALOG_MAX_BYTES);
});

test('a package is sold whole, by the terms of a sale of data, and its delivery is held against the edition', () => {
  const content = new TextEncoder().encode('the bytes of a zip');
  const edition = { number: 3, date: '2026-12-16', sha256: hex(content) };
  const record = { datasetId: 'tidy-notes', kind: 'package' as const, fields: [], rows: 0, edition };
  const base = { v: 2, dataset: 'tidy-notes', edition: 3, editionSha256: edition.sha256, price: '1.5', sale: 7, sealTo: 'ab'.repeat(43) };
  const whole = saleTerms({ ...base, buy: 'whole' }, record, { sha256 });
  assert.ok(whole.ok, JSON.stringify(whole));
  const byRow = saleTerms({ ...base, buy: 'rows', where: [], rows: 1 }, record, { sha256 });
  assert.deepEqual(byRow, { ok: false, message: 'A skill is only sold whole.' });
  assert.deepEqual(saleLines(whole.terms, 'package'), ['Skill: tidy-notes', 'Edition: 3', 'Buy: this edition', 'Price: 1.5']);
  assert.deepEqual(saleLines(whole.terms), ['Dataset: tidy-notes', 'Edition: 3', 'Buy: the whole dataset', 'Price: 1.5'], 'as before without a kind');
  const manifest = { v: 1, bytes: content.length, content: hex(content) } as never;
  assert.deepEqual(checkContent({ terms: whole.terms as SaleTerms, record, manifest, content }, { sha256 } as never), { ok: true, rows: 0, failures: [] });
  const other = checkContent({ terms: whole.terms as SaleTerms, record, manifest, content: new TextEncoder().encode('the bytes of a zap') }, { sha256 } as never);
  assert.deepEqual(other.failures.map((f) => f.code), ['CONTENT_HASH', 'EDITION_HASH']);
});
