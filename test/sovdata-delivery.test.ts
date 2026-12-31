/**
 * A delivery from the seller's side to the buyer's: the manifest, sealing and opening in parts, and the checks on what
 * was inside. The seller here is honest until a test changes one thing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { blake2b } from '@noble/hashes/blake2b';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';
import {
  MAX_PART_CONTENT,
  MAX_ROW_BYTES,
  MAX_SALE_BYTES,
  SealError,
  buildTree,
  canonicalJson,
  checkContent,
  checkManifest,
  concat,
  contentHash,
  decodeProof,
  encodeProof,
  equalBytes,
  fromHex,
  layerSizes,
  manifestHash,
  manifestText,
  openDelivery,
  pickRows,
  proveRows,
  readManifest,
  rowLeaf,
  saleSize,
  saleTerms,
  sealDelivery,
  sealPart,
  sealedSaleTerms,
  toHex,
  treeRoot,
  type ContentCheck,
  type Delivered,
  type ExpectedDelivery,
  type Field,
  type Hashes,
  type Manifest,
  type Question,
  type RowProof,
  type SaleRecord,
  type SaleTerms,
  type SealedSaleTerms,
  type VerusLib,
} from '../src/sovdata/index';

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
const H: Hashes = { sha256, blake2b: (b) => blake2b(b, { dkLen: 32, personalization: 'VerusDefaultHash' }) };
const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const hash = (s: string) => sha256(utf8(s));
const bytes = (...b: number[]) => Uint8Array.from(b);

/** The same numbers on every run: a failure can be looked at again. */
let seed = 20261216;
const below = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};

const FIELDS: Field[] = [
  { name: 'rank', type: 'number' },
  { name: 'title', type: 'string' },
  { name: 'genre', type: 'enum', values: ['drama', 'comedy', 'war'] },
  { name: 'seen', type: 'boolean' },
];
const ROWS: SaleRecord = { datasetId: 'movies', kind: 'rows', fields: FIELDS };
const FILE: SaleRecord = { datasetId: 'book', kind: 'file', fields: [] };
const JOB = 'f0'.repeat(16);

// ---- The seller's edition ----

interface Edition {
  number: number;
  lines: Uint8Array[];
  salts: Uint8Array[];
  content: Uint8Array;
  sha256: string;
  root: string;
  prove(rows: number[]): Uint8Array[];
}

/** One after the other, each with its line break. */
const join = (lines: Uint8Array[]) => concat(...lines.flatMap((line) => [line, bytes(10)]));

function editionOf(number: number, lines: Uint8Array[]): Edition {
  const salts = lines.map((_, i) => hash(`edition ${number}, row ${i}`));
  const tree = buildTree(concat(...lines.map((line, i) => rowLeaf(line, salts[i], H))), H);
  const sizes = layerSizes(lines.length);
  const node = (layer: number, i: number) => {
    const at = (sizes.slice(0, layer).reduce((a, b) => a + b, 0) + i) * 32;
    return tree.slice(at, at + 32);
  };
  const content = join(lines);
  return {
    number, lines, salts, content, sha256: toHex(sha256(content)), root: toHex(treeRoot(tree, lines.length, H)),
    prove: (rows) => proveRows(node, lines.length, [...rows].sort((a, b) => a - b), H),
  };
}

/** What a seller's file really holds: ties, gaps, wrong types, numbers no program can keep, keys twice, odd spacing. */
function oddLine(i: number): string {
  const rank = (i * 37) % 400;
  const genre = ['drama', 'comedy', 'war'][i % 3];
  switch (i % 10) {
    case 0: return `{"id":1234567890123456789${i},"rank":${rank},"genre":"${genre}"}`;
    case 1: return `{"title":"Nr. ${i}","genre":"${genre}"}`;
    case 2: return `{"rank":1,"rank":${rank},"title":"twice","genre":"${genre}"}`;
    case 3: return `{  "rank" :\t${rank} , "title":"ÉTÉ 🎬 ${i}" , "genre":"${genre}" }`;
    case 4: return `{"rank":"${rank}","title":"a text for a rank","genre":"${genre}"}`;
    case 5: return `{"rank":${rank}e0,"title":"🎬","genre":"${genre}","seen":true}`;
    case 6: return `{"rank":-0,"title":"\\ud83c\\udfac","genre":"${genre}","seen":false}`;
    default: return `{"rank":${rank},"title":"Film ${i}","genre":"${genre}","seen":${i % 2 === 0}}`;
  }
}
const EDITION = editionOf(3, Array.from({ length: 5000 }, (_, i) => utf8(oddLine(i))));
const NEXT = editionOf(4, EDITION.lines.map((line, i) => (i % 5 ? line : utf8(`{"rank":${(i * 37) % 400},"title":"new in 4","genre":"war"}`))));

// ---- One sale ----

type EditionRecord = Delivered['record'];

/** What the catalog says about an edition. */
const recordOf = (dataset: SaleRecord, { number, sha256 }: { number: number; sha256: string }, rows: number, rowsRoot?: string): EditionRecord =>
  ({ ...dataset, rows, edition: { number, date: '2026-12-16', sha256, ...(rowsRoot && { rowsRoot }) } });

interface Sale {
  terms: SaleTerms | SealedSaleTerms;
  termsHash: string;
  record: EditionRecord;
  /** What the buyer knows before anything comes. */
  expect: ExpectedDelivery;
  content: Uint8Array;
  proof?: RowProof;
}

const SEAL_TO = 'cd'.repeat(43);

function termsOf(record: SaleRecord, edition: { number: number; sha256: string }, question: Question, rows: number, sealTo = SEAL_TO, sale = 1) {
  const r = saleTerms({
    v: 2, dataset: record.datasetId, edition: edition.number, editionSha256: edition.sha256, ...question,
    rows: question.buy === 'rows' ? rows : undefined, price: '0.001', sale, sealTo,
  }, record, H);
  assert.ok(r.ok, r.ok ? '' : r.message);
  return r;
}

function sell(question: Question, over: { edition?: Edition; withRoot?: boolean; sealTo?: string; sale?: number } = {}): Sale {
  const { edition = EDITION, withRoot = true, sealTo, sale } = over;
  const picked = question.buy === 'rows' ? pickRows(edition.lines, question, FIELDS) : [];
  const { terms, hash: termsHash } = termsOf(ROWS, edition, question, picked.length, sealTo, sale);
  const common = { terms, termsHash, record: recordOf(ROWS, edition, edition.lines.length, withRoot ? edition.root : undefined) };
  if (question.buy === 'whole') {
    return { ...common, content: edition.content, expect: { jobHash: JOB, termsHash, terms, rows: edition.lines.length, bytes: edition.content.length } };
  }
  const content = join(picked.map((p) => p.line));
  const indexes = picked.map((p) => p.index);
  return {
    ...common, content,
    expect: { jobHash: JOB, termsHash, terms, rows: picked.length, bytes: content.length },
    proof: {
      contentSalt: hash(`content ${sale}`), indexes, rowsInEdition: withRoot ? edition.lines.length : 0,
      salts: withRoot ? indexes.map((i) => edition.salts[i]) : [], hashes: withRoot ? edition.prove(indexes) : [],
    },
  };
}

function sellFile(content: Uint8Array): Sale {
  const edition = { number: 1, sha256: toHex(sha256(content)) };
  const { terms, hash: termsHash } = termsOf(FILE, edition, { buy: 'whole' }, 0);
  return { terms, termsHash, content, record: recordOf(FILE, edition, 0), expect: { jobHash: JOB, termsHash, terms, rows: 0, bytes: content.length } };
}

/** The manifest that the seller of this sale signs, for parts sealed already. */
function manifestOf(sale: Sale, parts: Manifest['parts']): Manifest {
  const { terms, termsHash, expect, content, proof } = sale;
  return {
    v: 1, job: expect.jobHash, terms: termsHash, dataset: terms.dataset, edition: terms.edition, editionSha256: terms.editionSha256, buy: terms.buy,
    sealTo: terms.sealTo, rows: expect.rows, bytes: content.length, content: contentHash(content, proof ? proof.contentSalt : null, H), parts,
  };
}

function deliver(lib: VerusLib, sale: Sale): { manifest: Manifest; parts: Uint8Array[] } {
  const { parts, list } = sealDelivery(lib, {
    address: fromHex(sale.terms.sealTo), content: sale.content, proof: sale.proof && encodeProof(sale.proof),
  }, H);
  return { manifest: manifestOf(sale, list), parts };
}

/** Encrypts nothing, but makes parts of the same form and size. */
const PLAIN: VerusLib = {
  zGetEncryptionAddress: () => assert.fail('not used'),
  encryptData: (_address, data) => ({ epk: new Uint8Array(32).fill(9, 0, 1), objectdata: concat(data, new Uint8Array(16)) }),
  decryptData: (_ivk, _epk, objectdata) => objectdata.slice(0, -16),
};

/** What the buyer holds in hand once the parts are open. The manifest is right for this content and this proof. */
function given(sale: Sale, change: Partial<Delivered> = {}): Delivered {
  const { terms, record, content, proof } = sale;
  return { terms, record, manifest: deliver(PLAIN, sale).manifest, content, proof: proof && encodeProof(proof), ...change };
}

/** The same delivery under another record of the catalog, whatever is wrong with it. */
const under = (d: Delivered, record: object): Delivered => ({ ...d, record: { ...d.record, ...record } as EditionRecord });
const underEdition = (d: Delivered, edition: object): Delivered => under(d, { edition: { ...d.record.edition, ...edition } });

const codes = (r: ContentCheck) => {
  assert.equal(r.ok, r.failures.length === 0);
  assert.equal(new Set(r.failures.map((f) => f.code)).size, r.failures.length, 'one entry for each code');
  for (const f of r.failures) assert.ok(f.detail.length > 10 && f.detail.length <= 200 && /^[\x20-\x7e]+$/.test(f.detail), f.detail);
  // Buyer and seller read these in a dispute, so none of the words of the format are in them.
  for (const f of r.failures) assert.doesNotMatch(f.detail, /manifest|root\b|fingerprint|UTF-8|JSON|\bterms\b|bytes|content/i);
  return r.failures.map((f) => f.code);
};
const passes = (d: Delivered, rows: number, what = '') => assert.deepEqual(checkContent(d, H), { ok: true, rows, failures: [] }, what);
const refusal = (input: unknown, expect: ExpectedDelivery) => {
  const r = checkManifest(input, expect);
  assert.ok(!r.ok, 'the manifest was accepted');
  assert.deepEqual(Object.keys(r), ['ok', 'code', 'message']);
  return r.code;
};
const refuses = (fn: () => unknown, code: string, what = '') =>
  assert.throws(fn, (e) => e instanceof SealError && e.code === code, `${what}: expected ${code}`);

const TOP: Question = { buy: 'rows', where: [{ field: 'genre', op: 'in', value: ['drama', 'war'] }], sort: { field: 'rank', dir: 'desc' }, limit: 100 };
const DRAMAS: Question = { buy: 'rows', where: [{ field: 'genre', op: 'eq', value: 'drama' }, { field: 'rank', op: 'lte', value: 50 }] };

// ---- A whole sale, with the real library ----

test('honest sales go from the seller to the buyer', async () => {
  const lib = await sharedVerusLib();
  const key = lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), new Uint8Array(20).fill(2), new Uint8Array(20).fill(3), 1734330000);
  const sealTo = toHex(key.address);
  const book = sellFile(utf8('# A book\r\nwith no line break at its end'));
  const sales: [string, Sale, number][] = [
    ['the top 100', sell(TOP, { sealTo }), 100],
    ['conditions and no sort', sell(DRAMAS, { sealTo }), 317],
    ['no root', sell(TOP, { sealTo, withRoot: false }), 100],
    ['the whole', sell({ buy: 'whole' }, { sealTo }), 5000],
    ['a file', { ...book, terms: { ...book.terms, sealTo }, expect: { ...book.expect, terms: { ...book.terms, sealTo } } }, 0],
  ];
  for (const [what, sale, rows] of sales) {
    const { manifest, parts } = deliver(lib, sale);
    assert.equal(parts.length, sale.proof ? 2 : 1, what);

    const sent = JSON.parse(JSON.stringify(manifest));
    const checked = checkManifest(sent, sale.expect);
    assert.ok(checked.ok, `${what}: ${checked.ok ? '' : checked.message}`);
    assert.deepEqual(checked.manifest, manifest);
    assert.equal(manifestHash(checked.manifest, H), manifestHash(manifest, H));

    const opened = openDelivery(lib, key.ivk, checked.manifest, parts, H);
    assert.ok(equalBytes(opened.content, sale.content), what);
    assert.deepEqual(Object.keys(opened), sale.proof ? ['content', 'proof'] : ['content']);
    // A worker that hands over the buffer hands over nothing else.
    assert.equal(opened.content.buffer.byteLength, sale.content.length);
    passes(given(sale, { manifest: checked.manifest, ...opened }), rows, what);
  }
});

test('every question that a seller answers by the rules passes', () => {
  const wheres: Question[] = [
    { buy: 'rows', where: [] },
    { buy: 'rows', where: [{ field: 'rank', op: 'gte', value: 100 }], q: 'film' },
    { buy: 'rows', where: [{ field: 'title', op: 'contains', value: 'été' }] },
    { buy: 'rows', where: [{ field: 'title', op: 'contains', value: '🎬' }] },
    { buy: 'rows', where: [{ field: 'seen', op: 'eq', value: true }] },
  ];
  const sorts = [undefined, ...['rank', 'title', 'genre'].flatMap((field) => [{ field, dir: 'asc' as const }, { field, dir: 'desc' as const }])];
  let sales = 0;
  for (const where of wheres) {
    for (const sort of sorts) {
      // Many rows have the same rank, so most of these limits cut between equal rows.
      for (const limit of [1 + below(40), 300 + below(4000)]) {
        const sale = sell({ ...where, ...(sort && { sort }), limit } as Question, { withRoot: sales % 4 !== 0 });
        passes(given(sale), sale.expect.rows, JSON.stringify(sale.terms));
        sales++;
      }
    }
  }
  assert.equal(sales, 70);
});

// ---- The manifest ----

test('the text and the hash that the seller signs', () => {
  const manifest: Manifest = {
    v: 1, job: 'f0'.repeat(16), terms: '11'.repeat(32), dataset: 'movies', edition: 3, editionSha256: 'ab'.repeat(32), buy: 'rows', sealTo: SEAL_TO,
    rows: 100, bytes: 5000, content: '22'.repeat(32), parts: [{ kind: 'content', bytes: 5118, sha256: '33'.repeat(32) }, { kind: 'proof', bytes: 9000, sha256: '44'.repeat(32) }],
  };
  const canonical = `{"buy":"rows","bytes":5000,"content":"${'22'.repeat(32)}","dataset":"movies","edition":3,"editionSha256":"${'ab'.repeat(32)}","job":"${'f0'.repeat(16)}",`
    + `"parts":[{"bytes":5118,"kind":"content","sha256":"${'33'.repeat(32)}"},{"bytes":9000,"kind":"proof","sha256":"${'44'.repeat(32)}"}],`
    + `"rows":100,"sealTo":"${SEAL_TO}","terms":"${'11'.repeat(32)}","v":1}`;
  assert.equal(canonicalJson(manifest), canonical);
  // Worked out with Python's hashlib.
  assert.equal(manifestHash(manifest, H), 'c62bf562db1ec88f7f2602e2e0961a66bb590ede69110d1eef31acc83dc181f9');
});

/** The same sale in a sealed order. Its terms alone say how large it is. */
function sealedSale(sale: Sale): Sale {
  const { sale: _, v, ...same } = sale.terms as SaleTerms & { v: 2 };
  const r = sealedSaleTerms({ ...same, v: 3, ...(sale.terms.buy === 'rows' && { bytes: sale.content.length }) }, sale.record, H);
  assert.ok(r.ok, r.ok ? '' : r.message);
  const listed = { rows: sale.record.rows, bytes: sale.content.length };
  return { ...sale, terms: r.terms, termsHash: r.hash, expect: { jobHash: JOB, termsHash: r.hash, terms: r.terms, ...saleSize(r.terms, listed) } };
}

test('a sealed sale: the same manifest and the same checks, against terms v:3', () => {
  for (const [sale, rows] of [[sell(TOP), 100], [sell({ buy: 'whole' }), 5000], [sellFile(utf8('# A book\n')), 0]] as const) {
    const sealed = sealedSale(sale);
    const { manifest, parts } = deliver(PLAIN, sealed);
    const checked = checkManifest(manifest, sealed.expect);
    assert.ok(checked.ok, checked.ok ? '' : checked.message);
    passes(given(sealed, { manifest: checked.manifest, ...openDelivery(PLAIN, new Uint8Array(32), checked.manifest, parts, H) }), rows);
    assert.equal(refusal(deliver(PLAIN, sale).manifest, sealed.expect), 'MANIFEST_TERMS');
  }
});

test('the bytes of a sealed sale of rows are those that the buyer signed, whatever else the caller expects', () => {
  const sealed = sealedSale(sell(TOP));
  const { manifest } = deliver(PLAIN, { ...sealed, content: concat(sealed.content, utf8('{}\n')) });
  assert.equal(refusal(manifest, sealed.expect), 'MANIFEST_BYTES');
  assert.equal(refusal(manifest, { ...sealed.expect, bytes: manifest.bytes }), 'MANIFEST_BYTES');
});

test('the manifest as the words of a sealed delivery: one text for each, and it reads back', () => {
  const sealed = sealedSale(sell(TOP));
  const { manifest } = deliver(PLAIN, sealed);
  const text = manifestText(manifest);
  assert.equal(text, canonicalJson(manifest));
  assert.deepEqual(readManifest(text, sealed.expect), { ok: true, manifest });
  const said = (words: unknown) => { const r = readManifest(words, sealed.expect); return r.ok ? 'ok' : r.code; };
  for (const words of ['Here is your data.', '', '{', 'null', '[]', ` ${text}`, `${text}\n`, JSON.stringify(manifest), text.replace('"v":1', '"v":1.0'), text.replace('{', '{"v":1,'), undefined, null, 5, manifest]) {
    assert.equal(said(words), 'MANIFEST_FORM', String(words).slice(0, 40));
  }
  assert.equal(said(manifestText({ ...manifest, job: 'f1'.repeat(16) })), 'MANIFEST_JOB');
});

test('the fingerprint of bought rows needs the salt, and that of a whole purchase is the published one', () => {
  const content = utf8('{"a":1}\n');
  const salt = hash('salt');
  assert.equal(contentHash(content, null, H), toHex(sha256(content)));
  assert.equal(contentHash(content, salt, H), toHex(sha256(concat(content, salt))));
});

test('a manifest for something else is refused, with what is wrong about it', () => {
  const rows = sell(TOP);
  const whole = sell({ buy: 'whole' });
  const good = deliver(PLAIN, rows).manifest;
  const goodWhole = deliver(PLAIN, whole).manifest;
  assert.ok(checkManifest(good, rows.expect).ok);
  assert.ok(checkManifest(goodWhole, whole.expect).ok);
  const [content, proof] = good.parts;
  const other = '99'.repeat(32);
  // 100 rows of an edition without a root: no salts and no hashes.
  const smallest = { ...proof, bytes: deliver(PLAIN, sell(TOP, { withRoot: false })).manifest.parts[1].bytes };
  assert.ok(checkManifest({ ...good, parts: [content, smallest] }, rows.expect).ok);

  const bad: [string, string, object][] = [
    ['another job', 'MANIFEST_JOB', { job: 'f1'.repeat(16) }],
    ['other terms', 'MANIFEST_TERMS', { terms: other }],
    ['another dataset', 'MANIFEST_TERMS', { dataset: 'movie' }],
    ['another edition', 'MANIFEST_TERMS', { edition: 4 }],
    ['another fingerprint of the edition', 'MANIFEST_TERMS', { editionSha256: other }],
    ['the whole instead of rows', 'MANIFEST_TERMS', { buy: 'whole' }],
    ['another address', 'MANIFEST_ADDRESS', { sealTo: 'ce'.repeat(43) }],
    ['a row less', 'MANIFEST_ROWS', { rows: 99 }],
    ['a row more', 'MANIFEST_ROWS', { rows: 101 }],
    ['a byte less', 'MANIFEST_BYTES', { bytes: good.bytes - 1 }],
    ['a byte more', 'MANIFEST_BYTES', { bytes: good.bytes + 1 }],
    ['no parts', 'MANIFEST_PARTS', { parts: [] }],
    ['no proof', 'MANIFEST_PARTS', { parts: [content] }],
    ['no content', 'MANIFEST_PARTS', { parts: [proof] }],
    ['the proof first', 'MANIFEST_PARTS', { parts: [proof, content] }],
    ['two proofs', 'MANIFEST_PARTS', { parts: [content, proof, proof] }],
    ['two contents', 'MANIFEST_PARTS', { parts: [content, content] }],
    ['a content part too many', 'MANIFEST_PARTS', { parts: [content, content, proof] }],
    ['a kind nobody knows', 'MANIFEST_PARTS', { parts: [content, { ...proof, kind: 'salt' }] }],
    ['a content part a byte short', 'MANIFEST_PARTS', { parts: [{ ...content, bytes: content.bytes - 1 }, proof] }],
    ['a content part a byte long', 'MANIFEST_PARTS', { parts: [{ ...content, bytes: content.bytes + 1 }, proof] }],
    ['a proof of nothing', 'MANIFEST_PARTS', { parts: [content, { ...proof, bytes: 0 }] }],
    ['a proof too small for the numbers of its rows', 'MANIFEST_PARTS', { parts: [content, { ...smallest, bytes: smallest.bytes - 1 }] }],
    ['a proof larger than a part', 'MANIFEST_PARTS', { parts: [content, { ...proof, bytes: MAX_PART_CONTENT + 123 }] }],
    ['a size in text', 'MANIFEST_PARTS', { parts: [content, { ...proof, bytes: String(proof.bytes) }] }],
    ['a part with more keys', 'MANIFEST_PARTS', { parts: [content, { ...proof, name: 'x' }] }],
    ['a part with fewer keys', 'MANIFEST_PARTS', { parts: [content, { kind: 'proof', bytes: proof.bytes }] }],
    ['a key of a part under another name', 'MANIFEST_PARTS', { parts: [content, { kind: 'proof', size: proof.bytes, sha256: proof.sha256 }] }],
    ['a fingerprint in capitals', 'MANIFEST_PARTS', { parts: [content, { ...proof, sha256: proof.sha256.toUpperCase().replace(/\d/g, 'A') }] }],
    ['a part that is null', 'MANIFEST_PARTS', { parts: [content, null] }],
    ['another version', 'MANIFEST_FORM', { v: 2 }],
    ['a key more', 'MANIFEST_FORM', { sale: 1 }],
    ['a job that is null', 'MANIFEST_FORM', { job: null }],
    ['terms that are a number', 'MANIFEST_FORM', { terms: 5 }],
    ['rows in text', 'MANIFEST_FORM', { rows: '100' }],
    ['half a row', 'MANIFEST_FORM', { rows: 99.5 }],
    ['bytes below zero', 'MANIFEST_FORM', { bytes: -1 }],
    ['a short fingerprint', 'MANIFEST_FORM', { content: good.content.slice(1) }],
    ['parts that are no list', 'MANIFEST_FORM', { parts: { 0: content, 1: proof, length: 2 } }],
  ];
  for (const [what, code, change] of bad) assert.equal(refusal({ ...good, ...change }, rows.expect), code, what);
  for (const key of Object.keys(good)) {
    const { [key as 'v']: _, ...rest } = good;
    assert.equal(refusal(rest, rows.expect), 'MANIFEST_FORM', `no ${key}`);
    assert.equal(refusal({ ...rest, [`${key}s`]: good[key as 'v'] }, rows.expect), 'MANIFEST_FORM', `${key} under another name`);
  }

  const badWhole: [string, string, object][] = [
    ['a proof', 'MANIFEST_PARTS', { parts: [...goodWhole.parts, proof] }],
    ['a row less than the edition has', 'MANIFEST_ROWS', { rows: 4999 }],
    ['not the fingerprint of the edition', 'MANIFEST_TERMS', { content: other }],
  ];
  for (const [what, code, change] of badWhole) assert.equal(refusal({ ...goodWhole, ...change }, whole.expect), code, what);
});

test('a manifest is for one sale: the same question under another sale number is another', () => {
  const first = sell(TOP, { sale: 1 });
  const second = sell(TOP, { sale: 2 });
  assert.equal(refusal(deliver(PLAIN, second).manifest, first.expect), 'MANIFEST_TERMS');
  assert.equal(refusal({ ...deliver(PLAIN, first).manifest, job: 'f1'.repeat(16) }, first.expect), 'MANIFEST_JOB');
});

test('what the caller expects must fit together, and nothing matches a thing that is not there', () => {
  const sale = sell(TOP);
  const { manifest } = deliver(PLAIN, sale);
  // The price answer says 99 rows, the terms say 100.
  assert.equal(refusal({ ...manifest, rows: 99 }, { ...sale.expect, rows: 99 }), 'MANIFEST_ROWS');
  for (const nothing of [null, undefined, '']) {
    for (const key of ['jobHash', 'termsHash', 'rows', 'bytes'] as const) {
      const expect = { ...sale.expect, [key]: nothing } as unknown as ExpectedDelivery;
      refusal(manifest, expect);
      refusal({ ...manifest, [key.replace('Hash', '')]: nothing }, expect);
    }
  }
});

test('a delivery has at most 100 MB', () => {
  const sale = sell({ buy: 'whole' });
  const { manifest } = deliver(PLAIN, sale);
  const full = { kind: 'content' as const, bytes: MAX_PART_CONTENT + 122, sha256: '55'.repeat(32) };
  const ofSize = (size: number) => ({ ...manifest, bytes: size, parts: [...Array.from({ length: 6 }, () => full), { ...full, bytes: size - 6 * MAX_PART_CONTENT + 122 }] });
  assert.equal(MAX_SALE_BYTES, 104857600);
  assert.ok(checkManifest(ofSize(104857600), { ...sale.expect, bytes: 104857600 }).ok);
  assert.equal(refusal(ofSize(104857601), { ...sale.expect, bytes: 104857601 }), 'MANIFEST_BYTES');
  assert.equal(sealDelivery(PLAIN, { address: new Uint8Array(43), content: new Uint8Array(104857600) }, H).list.length, 7);
});

test('the accepted manifest is rebuilt, so nobody can change it afterwards', () => {
  const sale = sell(TOP);
  const sent = deliver(PLAIN, sale).manifest;
  const r = checkManifest(sent, sale.expect);
  assert.ok(r.ok);
  assert.notEqual(r.manifest, sent);
  const before = manifestHash(r.manifest, H);
  sent.parts[0].sha256 = '00'.repeat(32);
  sent.parts.pop();
  assert.equal(manifestHash(r.manifest, H), before);
  // A value that is another one each time it is read is read once.
  let reads = 0;
  const shifty = Object.defineProperty({ ...deliver(PLAIN, sale).manifest }, 'rows', { enumerable: true, get: () => (reads++ ? 1 : 100) });
  const kept = checkManifest(shifty, sale.expect);
  assert.ok(kept.ok && kept.manifest.rows === 100);
});

test('a manifest that is not plain data, or is far too large, is refused at once and never throws', { timeout: 20000 }, () => {
  const sale = sell(TOP);
  const { manifest } = deliver(PLAIN, sale);
  const throwing = new Proxy({}, { ownKeys: () => { throw Symbol('no'); }, get: () => { throw null; } });
  const hostile: unknown[] = [
    null, undefined, 7, 'text', [], [manifest], {}, () => manifest, throwing, new Map(Object.entries(manifest)), JSON.stringify(manifest),
    Object.fromEntries(Array.from({ length: 1000000 }, (_, i) => [`k${i}`, i])),
    { ...manifest, parts: throwing },
    { ...manifest, parts: [manifest.parts[0], throwing] },
    { ...manifest, parts: new Array(4294967295) },
    { ...manifest, parts: new Array(2) },
    { ...manifest, parts: Array.from({ length: 1000000 }, () => manifest.parts[0]) },
    { ...manifest, dataset: 'x'.repeat(10000000) },
    { ...manifest, content: 'a'.repeat(10000000) },
    { ...manifest, get job() { throw new Error('no'); } },
  ];
  const start = performance.now();
  for (const input of hostile) assert.match(refusal(input, sale.expect), /^MANIFEST_(FORM|TERMS|PARTS)$/);
  assert.equal(refusal(throwing, sale.expect), 'MANIFEST_FORM');
  assert.ok(performance.now() - start < 5000);
});

test('3,000 manifests with one part changed: a refusal, never an error, and nothing of the seller in it', () => {
  const sale = sell(TOP);
  const good = deliver(PLAIN, sale).manifest;
  const junk: unknown[] = [null, undefined, '', 'MARK'.repeat(50), -1, 0, 1.5, 2 ** 53, NaN, true, [], {}, [['MARK']], { MARK: 1 }, '\u202e', 'AB'.repeat(32)];
  for (let i = 0; i < 3000; i++) {
    const m = structuredClone(good);
    const target: object = [m, m.parts[0], m.parts[1]][below(3)];
    const keys = Object.keys(target);
    const key = below(5) ? keys[below(keys.length)] : `MARK${i}`;
    const value = junk[below(junk.length)];
    if (below(8) || !keys.includes(key)) Object.assign(target, { [key]: value });
    else delete target[key as keyof object];
    const r = checkManifest(m, sale.expect);
    assert.ok(!r.ok, `${key}: ${String(value)}`);
    assert.ok(!r.message.includes('MARK') && r.message.length <= 200, r.message);
  }
});

// ---- Sealing and opening in parts ----

test('the content is cut after every 16777216 bytes', async () => {
  const lib = await sharedVerusLib();
  const key = lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), new Uint8Array(20).fill(2), new Uint8Array(20).fill(3), 2);
  for (const [size, cuts] of [[16777216, [16777216]], [16777217, [16777216, 1]]] as [number, number[]][]) {
    const content = new Uint8Array(size).fill(65);
    content[size - 1] = 66;
    const sale = sellFile(content);
    const { parts, list } = sealDelivery(lib, { address: key.address, content }, H);
    assert.deepEqual(list.map((p) => p.kind), cuts.map(() => 'content'));
    assert.deepEqual(list.map((p) => p.bytes), parts.map((p) => p.length));
    assert.deepEqual(list.map((p) => p.sha256), parts.map((p) => toHex(sha256(p))));
    const r = checkManifest(manifestOf(sale, list), sale.expect);
    assert.ok(r.ok, r.ok ? '' : r.message);
    const opened = openDelivery(lib, key.ivk, r.manifest, parts, H);
    assert.ok(equalBytes(opened.content, content));
    assert.equal(opened.content.buffer.byteLength, size);
    passes(given(sale, { manifest: r.manifest, ...opened }), 0);
  }
});

test('the size of a sealed part is the one a manifest must name, at every width of its lengths', async () => {
  const lib = await sharedVerusLib();
  const { address } = lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), new Uint8Array(20).fill(2), new Uint8Array(20).fill(3), 3);
  const around = (n: number, down: number) => Array.from({ length: down + 3 }, (_, i) => n - down + i);
  for (const size of [0, 1, 2, ...around(253, 90), ...around(65536, 90)]) {
    const sale = sellFile(new Uint8Array(size).fill(65));
    const { list } = sealDelivery(lib, { address, content: sale.content }, H);
    const r = checkManifest(manifestOf(sale, list), sale.expect);
    assert.ok(r.ok, `${size} bytes: ${r.ok ? '' : r.message}`);
  }
});

test('an empty content is one empty part', () => {
  const sale = sellFile(new Uint8Array(0));
  const { manifest, parts } = deliver(PLAIN, sale);
  assert.equal(parts.length, 1);
  assert.ok(checkManifest(manifest, sale.expect).ok);
  const opened = openDelivery(PLAIN, new Uint8Array(32), manifest, parts, H);
  passes(given(sale, opened), 0);
});

test('a part that was swapped, changed, left out or added is never opened', async () => {
  const lib = await sharedVerusLib();
  const key = lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), new Uint8Array(20).fill(2), new Uint8Array(20).fill(3), 4);
  const sale = sell(TOP, { sealTo: toHex(key.address) });
  const { manifest, parts } = deliver(lib, sale);
  // The same content to the same address, sealed once more.
  const again = deliver(lib, sale);
  const [content, proof] = parts;
  const changed = content.slice();
  changed[changed.length - 40] ^= 1;
  let opened = 0;
  const watching: VerusLib = { ...lib, decryptData: (...a) => { opened++; return lib.decryptData(...a); } };
  const open = (p: unknown, m: unknown = manifest, ivk = key.ivk) => () => openDelivery(watching, ivk, m as Manifest, p as Uint8Array[], H);

  const bad: [string, unknown, unknown?][] = [
    ['swapped', [proof, content]],
    ['the same twice', [content, content]],
    ['one of another delivery', [content, again.parts[1]]],
    ['all of another delivery', again.parts],
    ['one byte changed', [changed, proof]],
    ['cut short', [content.subarray(0, -1), proof]],
    ['a byte more', [concat(content, bytes(0)), proof]],
    ['one left out', [content]],
    ['one too many', [content, proof, proof]],
    ['none', []],
    ['no bytes', [content, null]],
    ['a list that is none', null],
    ['text', ['a', 'b']],
    ['a hole', [content, , proof].slice(0, 2)],
    ['no manifest', parts, null],
    ['no parts in the manifest', parts, {}],
    ['a manifest with a hole', parts, { parts: [manifest.parts[0], null] }],
  ];
  for (const [what, p, m] of bad) refuses(open(p, m), 'SEAL_WIRE', what);
  assert.equal(opened, 0);
  assert.throws(open([content, again.parts[1]]), /part 2 /);

  // A part that the manifest names and the key doesn't open: what openPart says.
  const { ivk } = lib.zGetEncryptionAddress(new Uint8Array(32).fill(7), new Uint8Array(20).fill(2), new Uint8Array(20).fill(3), 5);
  refuses(open(parts, manifest, ivk), 'SEAL_OPEN_FAILED', 'the key of another sale');
  refuses(open(parts, manifest, new Uint8Array(31)), 'SEAL_KEY', 'a short key');
  const forged = { ...manifest, parts: manifest.parts.map((p) => ({ ...p, bytes: 3, sha256: toHex(sha256(bytes(1, 5, 0))) })) };
  refuses(open([bytes(1, 5, 0), bytes(1, 5, 0)], forged), 'SEAL_WIRE', 'no part at all');
});

test('a seller who names the parts in the wrong order is found out by the fingerprint', () => {
  const content = new Uint8Array(2 * MAX_PART_CONTENT + 5).fill(65);
  content.fill(66, MAX_PART_CONTENT);
  const sale = sellFile(content);
  const { manifest, parts } = deliver(PLAIN, sale);
  const swapped = { ...manifest, parts: [manifest.parts[1], manifest.parts[0], manifest.parts[2]] };
  assert.ok(checkManifest(swapped, sale.expect).ok, 'the sizes are the same');
  const opened = openDelivery(PLAIN, new Uint8Array(32), swapped, [parts[1], parts[0], parts[2]], H);
  assert.deepEqual(codes(checkContent(given(sale, opened), H)), ['CONTENT_HASH', 'EDITION_HASH']);
});

test('sealDelivery refuses what nobody would accept, with a SealError', () => {
  const address = new Uint8Array(43);
  const seal = (x: object) => () => sealDelivery(PLAIN, { address, content: utf8('x'), ...x } as never, H);
  refuses(seal({ content: 'text' }), 'SEAL_WIRE');
  refuses(seal({ content: undefined }), 'SEAL_WIRE');
  refuses(seal({ content: [1, 2] }), 'SEAL_WIRE');
  refuses(seal({ proof: 'text' }), 'SEAL_WIRE');
  refuses(seal({ address: new Uint8Array(42) }), 'SEAL_KEY');
  refuses(seal({ proof: new Uint8Array(MAX_PART_CONTENT + 1) }), 'SEAL_TOO_LARGE');
  refuses(seal({ content: new Uint8Array(104857601) }), 'SEAL_TOO_LARGE');
  assert.equal(sealDelivery(PLAIN, { address, content: utf8('x'), proof: utf8('y') }, H).parts.length, 2);
});

// ---- The checks on the content ----

/** A delivery with one thing changed by the seller, who signs a manifest that fits it. */
const cheat = (sale: Sale, change: (p: { lines: Uint8Array[]; proof: RowProof }) => void, over: Partial<Delivered> = {}): Delivered => {
  const lines = text(sale.content).split('\n').slice(0, -1).map(utf8);
  const proof = structuredClone(sale.proof!);
  change({ lines, proof });
  return given({ ...sale, content: join(lines), proof }, over);
};
const failuresOf = (d: Delivered) => codes(checkContent(d, H));
const detailOf = (d: Delivered) => checkContent(d, H).failures.map((f) => f.detail).join(' ');
const swap = <T>(list: T[], a: number, b: number) => { [list[a], list[b]] = [list[b], list[a]]; };

test('one thing changed in bought rows, and the check that notices', () => {
  const sale = sell(TOP);
  const noSort = sell(DRAMAS);
  const invented = utf8('{"rank":399,"title":"never published","genre":"war"}');
  const good = given(sale);
  passes(good, 100);

  const bad: [string, string[], Delivered][] = [
    ['a row invented', ['ROW_PROOF'], cheat(sale, ({ lines }) => { lines[0] = invented; })],
    ['a row changed by one space', ['ROW_PROOF'], cheat(sale, ({ lines }) => { lines[7] = utf8(text(lines[7]).replace('{', '{ ')); })],
    ['a row removed', ['ROW_COUNT'], cheat(sale, ({ lines }) => { lines.splice(50, 1); })],
    ['a row removed, also from the proof', ['ROW_COUNT'], cheat(sale, ({ lines, proof }) => { lines.splice(50, 1); proof.indexes.splice(50, 1); proof.salts.splice(50, 1); })],
    ['a row removed only from the proof', ['ROW_COUNT'], cheat(sale, ({ proof }) => { proof.indexes.splice(50, 1); proof.salts.splice(50, 1); })],
    ['a row there twice', ['ROW_PROOF'], cheat(sale, ({ lines, proof }) => { lines[1] = lines[0]; proof.indexes[1] = proof.indexes[0]; proof.salts[1] = proof.salts[0]; })],
    ['a proof for more rows, with numbers that are wrong as well', ['ROW_COUNT'], cheat(sale, ({ proof }) => { proof.indexes.push(9999, 9999); proof.salts.push(hash('a'), hash('b')); })],
    ['two rows swapped, in the proof too', ['ORDER'], cheat(sale, ({ lines, proof }) => { for (const list of [lines, proof.indexes, proof.salts]) swap<unknown>(list, 3, 90); })],
    ['two rows swapped', ['ORDER', 'ROW_PROOF'], cheat(sale, ({ lines }) => { swap(lines, 3, 90); })],
    ['two equal rows swapped, in the proof too', ['ORDER'], cheat(sale, ({ lines, proof }) => { for (const list of [lines, proof.indexes, proof.salts]) swap<unknown>(list, 0, 1); })],
    ['no sort asked, two rows swapped, in the proof too', ['ORDER'], cheat(noSort, ({ lines, proof }) => { for (const list of [lines, proof.indexes, proof.salts]) swap<unknown>(list, 3, 4); })],
    ['a row of another edition', ['ROW_PROOF'], cheat(sale, ({ lines, proof }) => {
      const k = proof.indexes.findIndex((i) => i % 5 === 0);
      lines[k] = NEXT.lines[proof.indexes[k]];
      proof.salts[k] = NEXT.salts[proof.indexes[k]];
    })],
    ['a true row that nobody asked for', ['ROW_NOT_MATCHING', 'ORDER', 'ROW_PROOF'], cheat(sale, ({ lines, proof }) => {
      const i = EDITION.lines.findIndex((l) => text(l).includes('comedy'));
      lines[9] = EDITION.lines[i];
      proof.indexes[9] = i;
      proof.salts[9] = EDITION.salts[i];
    })],
    ['a line that is no row', ['ROW_UNREADABLE', 'ROW_PROOF'], cheat(sale, ({ lines }) => { lines[4] = utf8('[1]'); })],
    ['an empty line', ['ROW_UNREADABLE', 'ROW_PROOF'], cheat(sale, ({ lines }) => { lines[4] = utf8(''); })],
    ['a byte order mark', ['ROW_UNREADABLE', 'ROW_PROOF'], cheat(sale, ({ lines }) => { lines[0] = concat(bytes(0xef, 0xbb, 0xbf), lines[0]); })],
    ['another salt of a row', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.salts[2] = hash('another'); })],
    ['a hash changed', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.hashes[2] = hash('another'); })],
    ['a hash too few', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.hashes.pop(); })],
    ['a row number outside the edition', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.indexes[99] = 5000; })],
    ['an edition of another size', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.rowsInEdition = 4999; })],
    ['a proof without a root', ['ROW_PROOF'], cheat(sale, ({ proof }) => { proof.rowsInEdition = 0; proof.salts = []; proof.hashes = []; })],
    // The rest is changed after the seller made the manifest.
    ['a byte less', ['CONTENT_SIZE'], { ...good, content: good.content.slice(0, -1) }],
    ['a byte more', ['CONTENT_SIZE'], { ...good, content: concat(good.content, bytes(10)) }],
    ['a byte changed', ['CONTENT_HASH'], { ...good, content: good.content.with(5, 65) }],
    ['another salt of the content', ['CONTENT_HASH'], { ...good, proof: encodeProof({ ...sale.proof!, contentSalt: hash('another') }) }],
    ['a fingerprint without the salt', ['CONTENT_HASH'], { ...good, manifest: { ...good.manifest, content: toHex(sha256(good.content)) } }],
    ['no proof', ['PROOF_MISSING'], { ...good, proof: undefined }],
    ['a proof cut short', ['ROW_PROOF'], { ...good, proof: good.proof!.slice(0, -1) }],
    ['an empty proof', ['ROW_PROOF'], { ...good, proof: new Uint8Array(0) }],
    ['the catalog has a row more', ['ROW_PROOF'], under(good, { rows: 5001 })],
    ['the catalog has another root', ['ROW_PROOF'], underEdition(good, { rowsRoot: NEXT.root })],
    ['terms that count a row less', ['ROW_COUNT'], { ...good, terms: { ...sale.terms, rows: 99 } as SaleTerms }],
    ['terms with another order', ['ORDER'], { ...good, terms: { ...sale.terms, sort: { field: 'rank', dir: 'asc' } } as SaleTerms }],
    ['terms with other conditions', ['ROW_NOT_MATCHING'], { ...good, terms: { ...sale.terms, where: [{ field: 'genre', op: 'eq', value: 'war' }] } as SaleTerms }],
  ];
  for (const [what, expected, d] of bad) assert.deepEqual(failuresOf(d), expected, what);
});

test('without a root the row numbers still count, and a proof that claims a root is refused', () => {
  const sale = sell(TOP, { withRoot: false });
  // A database says null for what isn't there.
  for (const rowsRoot of [undefined, null]) passes(underEdition(given(sale), { rowsRoot }), 100);
  assert.deepEqual(failuresOf(cheat(sale, ({ proof }) => { proof.indexes[1] = proof.indexes[0]; })), ['ROW_PROOF']);
  assert.deepEqual(failuresOf(cheat(sale, ({ proof }) => { proof.indexes[1] = 5000; })), ['ROW_PROOF']);
  assert.deepEqual(failuresOf(cheat(sale, ({ lines, proof }) => { swap(lines, 3, 90); swap(proof.indexes, 3, 90); })), ['ORDER']);
  // Nothing to hold it against: a caller who forgets the root must not take it for a proof.
  assert.deepEqual(failuresOf(underEdition(given(sell(TOP)), { rowsRoot: undefined })), ['ROW_PROOF']);
});

test('one thing changed in a whole purchase, and the check that notices', () => {
  const sale = sell({ buy: 'whole' });
  const good = given(sale);
  passes(good, 5000);
  const next = sell({ buy: 'whole' }, { edition: NEXT });
  const bad: [string, string[], Delivered][] = [
    ['a byte less', ['CONTENT_SIZE'], { ...good, content: good.content.slice(0, -1) }],
    ['a byte changed', ['CONTENT_HASH', 'EDITION_HASH'], { ...good, content: good.content.with(5, 65) }],
    ['another edition, under a manifest that fits it', ['EDITION_HASH'], given(next, { terms: sale.terms, record: sale.record })],
    ['a manifest with another fingerprint', ['CONTENT_HASH'], { ...good, manifest: { ...good.manifest, content: '00'.repeat(32) } }],
    ['a row less than the catalog says', ['ROW_COUNT'], under(good, { rows: 5001 })],
    ['a row more than the catalog says', ['ROW_COUNT'], under(good, { rows: 4999 })],
  ];
  for (const [what, expected, d] of bad) {
    assert.deepEqual(failuresOf(d), expected, what);
    // Counted, unless these aren't the published bytes: then the number would say nothing about the edition.
    assert.equal(checkContent(under(d, { rows: 1 }), H).rows, expected[0] === 'ROW_COUNT' ? 5000 : 0, what);
  }
});

test('a whole purchase is the published bytes, whatever they are', () => {
  const published = (content: Uint8Array, rows: number) => {
    const edition = { number: 1, sha256: toHex(sha256(content)) };
    const { terms, hash: termsHash } = termsOf(ROWS, edition, { buy: 'whole' }, 0);
    return given({ terms, termsHash, content, record: recordOf(ROWS, edition, rows), expect: { jobHash: JOB, termsHash, terms, rows, bytes: content.length } });
  };
  passes(published(utf8('not json\n\n{"a":1}\n'), 3), 3);
  passes(published(utf8('{"a":1}\n{"a":2}'), 2), 2, 'a last line without its line break is a line');
  passes(published(utf8('{"a":1}\r\n'), 1), 1);
  passes(published(new Uint8Array(0), 0), 0);
  passes(published(utf8('\n'), 1), 1);
  passes(published(utf8('x'), 1), 1);
  // A file's bytes are not lines.
  passes(given(sellFile(utf8('a\nb\nc\n'))), 0);
});

test('a line ends at \\n and nowhere else', () => {
  const lines = ['{"rank":1,"title":"a\\r\\u2028b"}', '{"rank":2,"title":"a\u2028b\u2029c\u0085"}', '{"rank":3}\r', '{"rank":4}'].map(utf8);
  const edition = editionOf(1, lines);
  const sale = sell({ buy: 'rows', where: [{ field: 'rank', op: 'gte', value: 0 }] }, { edition });
  assert.equal(sale.expect.rows, 4);
  passes(given(sale), 4);
  passes(given(sell({ buy: 'whole' }, { edition })), 4);

  const open = { ...sale, content: sale.content.slice(0, -1) };
  assert.deepEqual(failuresOf(given(open)), ['ROW_UNREADABLE']);
  assert.match(detailOf(given(open)), /Row 4 has no line break/);
  const doubled = { ...sale, content: concat(sale.content, bytes(10)) };
  assert.deepEqual(failuresOf(given(doubled)), ['ROW_COUNT'], 'an empty line is a line');
});

test('a column may have the name of something every object inherits', () => {
  const fields: Field[] = [{ name: '__proto__', type: 'number' }, { name: 'toString', type: 'string' }];
  const lines = ['{"__proto__":2,"toString":"b"}', '{"toString":"a"}', '{"__proto__":1}', '{"__proto__":3,"toString":"c"}'].map(utf8);
  const edition = editionOf(1, lines);
  for (const field of ['__proto__', 'toString']) {
    for (const dir of ['asc', 'desc'] as const) {
      const question: Question = { buy: 'rows', where: [], sort: { field, dir } };
      const r = saleTerms({
        v: 2, dataset: 'movies', edition: 1, editionSha256: edition.sha256, ...question, rows: 4, price: '1', sale: 1, sealTo: SEAL_TO,
      }, { ...ROWS, fields }, H);
      assert.ok(r.ok);
      const indexes = pickRows(lines, question, fields).map((p) => p.index);
      const answer = (order: number[]) => given({
        terms: r.terms, termsHash: r.hash, content: join(order.map((i) => lines[i])), record: recordOf({ ...ROWS, fields }, edition, 4, edition.root),
        expect: { jobHash: JOB, termsHash: r.hash, terms: r.terms, rows: 4, bytes: edition.content.length },
        proof: { contentSalt: hash('x'), rowsInEdition: 4, indexes: order, salts: order.map((i) => edition.salts[i]), hashes: [] },
      });
      passes(answer(indexes), 4, `${field} ${dir}`);
      assert.deepEqual(failuresOf(answer([...indexes.slice(1), indexes[0]])), ['ORDER'], `${field} ${dir}`);
    }
  }
});

test('a row of exactly 262144 bytes is a row, and a longer one is not', () => {
  const long = (size: number) => utf8(`{"rank":1,"title":"${'x'.repeat(size - 21)}"}`);
  assert.equal(long(MAX_ROW_BYTES).length, MAX_ROW_BYTES);
  const one: Question = { buy: 'rows', where: [] };
  const sale = sell(one, { edition: editionOf(1, [long(MAX_ROW_BYTES)]) });
  passes(given(sale), 1);
  const over = cheat(sale, ({ lines }) => { lines[0] = long(MAX_ROW_BYTES + 1); });
  assert.deepEqual(failuresOf(over), ['ROW_UNREADABLE', 'ROW_PROOF']);
});

test('the first of a kind is named, with its place in the answer, and only once', () => {
  const sale = sell(TOP);
  const many = cheat(sale, ({ lines }) => {
    for (const k of [12, 30, 31]) lines[k] = utf8(`<b>${'MARK'.repeat(200)}\u202e`);
    for (const k of [20, 40]) lines[k] = utf8('{"rank":5000,"genre":"comedy","title":"MARK"}');
  });
  const r = checkContent(many, H);
  assert.deepEqual(codes(r), ['ROW_UNREADABLE', 'ROW_NOT_MATCHING', 'ORDER', 'ROW_PROOF']);
  assert.equal(r.rows, 100);
  assert.match(r.failures[0].detail, /Row 13 /);
  assert.match(r.failures[1].detail, /Row 21 /);
  assert.match(r.failures[2].detail, /Row 21 .* row 20/);
  assert.ok(!JSON.stringify(r).includes('MARK'));

  // A row nobody can read has no place in the order: the one after it is compared with the one before it.
  const unread = cheat(sale, ({ lines }) => { lines[12] = utf8('x'); });
  assert.deepEqual(failuresOf(unread), ['ROW_UNREADABLE', 'ROW_PROOF']);
  const around = cheat(sale, ({ lines, proof }) => { for (const list of [lines, proof.indexes, proof.salts]) swap<unknown>(list, 11, 13); lines[12] = utf8('x'); });
  assert.match(detailOf(around), /Row 14 .* row 12/);
  assert.match(detailOf(cheat(sale, ({ proof }) => { proof.indexes[6] = 5000; })), /Row 7 /);
  assert.match(detailOf(cheat(sale, ({ proof }) => { proof.indexes[6] = proof.indexes[2]; })), /Row 7 /);
});

test('once the size or the fingerprint is wrong, no line is read', () => {
  const sale = sell(TOP);
  const good = given(sale);
  const parse = JSON.parse;
  const stopped = (d: Delivered) => {
    JSON.parse = () => assert.fail('a line was read');
    try { return checkContent(d, H); } finally { JSON.parse = parse; }
  };
  assert.equal(stopped({ ...good, content: good.content.with(0, 65) }).rows, 0);
  assert.equal(stopped({ ...good, content: good.content.slice(1) }).rows, 0);
  assert.equal(stopped({ ...good, proof: undefined }).rows, 0);
  assert.equal(stopped({ ...good, proof: utf8('x') }).rows, 0);
  // Nor when the number of lines is wrong: there may be 100 million of them.
  assert.equal(stopped({ ...good, terms: { ...sale.terms, rows: 99 } as SaleTerms }).rows, 100);
  assert.equal(stopped(given(sell({ buy: 'whole' }))).ok, true, 'and never in a whole purchase');
});

test('anything that is not a delivery is a failure and never an error', () => {
  const sale = sell(TOP);
  const good = given(sale);
  const whole = given(sell({ buy: 'whole' }));
  const junk: unknown[] = [null, undefined, 0, 'text', [], {}, [1, 2], new Uint8Array(0), new Uint8Array(99), new Uint16Array(4), new ArrayBuffer(8)];
  for (const x of junk) {
    for (const d of [good, whole]) {
      assert.deepEqual(codes(checkContent({ ...d, content: x as Uint8Array }, H)), ['CONTENT_SIZE']);
      assert.deepEqual(codes(checkContent({ ...d, manifest: x as Manifest }, H)), ['CONTENT_SIZE']);
    }
    assert.deepEqual(codes(checkContent({ ...good, proof: x as Uint8Array }, H)), [x === undefined || x === null ? 'PROOF_MISSING' : 'ROW_PROOF']);
  }
});

test("what the caller gets wrong is thrown before anything of the seller's is looked at, and is never a verdict", () => {
  const rows = given(sell(TOP));
  const whole = given(sell({ buy: 'whole' }));
  const book = given(sellFile(utf8('a book')));
  const look = () => { throw new Error('looked at'); };
  const sent = { manifest: { get: look }, content: { get: look }, proof: { get: look } };
  const unread = (d: Delivered) => Object.defineProperties({ terms: d.terms, record: d.record }, sent) as Delivered;
  const wrong = (what: string, d: Delivered) =>
    assert.throws(() => checkContent(unread(d), H), (e) => e instanceof TypeError && /^(The record|The terms)/.test(e.message), what);

  for (const good of [rows, whole, book]) {
    assert.throws(() => checkContent(unread(good), H), /looked at/, 'nothing wrong here');
    const { edition } = good.record;
    const records: [string, Delivered][] = [
      ['another dataset', under(good, { datasetId: 'others' })],
      ['the next edition', under(good, { edition: { ...edition, number: edition.number + 1, sha256: NEXT.sha256 } })],
      ['the edition before it with the same content', underEdition(good, { number: edition.number - 1 })],
      ['the edition after it with the same content', underEdition(good, { number: edition.number + 1 })],
      ['the same number with other content', underEdition(good, { sha256: NEXT.sha256 })],
      ['an edition number in text', underEdition(good, { number: String(edition.number) })],
      ['no edition', under(good, { edition: undefined })],
      ...[undefined, null, '5000', 5000n, 4999.5, -1, NaN, Infinity, 2 ** 53, [5000]].map((n): [string, Delivered] => [`${typeof n} ${String(n)} rows`, under(good, { rows: n })]),
      ...['', '0', EDITION.root.toUpperCase(), EDITION.root.slice(1), `${EDITION.root}0`, `0x${EDITION.root}`, 0, false, [EDITION.root], {}, fromHex(EDITION.root)]
        .map((r): [string, Delivered] => [`${String(r)} for a root`, underEdition(good, { rowsRoot: r })]),
      ...[undefined, null, '', 'Rows', 'table', ['rows']].map((k): [string, Delivered] => [`the kind ${String(k)}`, under(good, { kind: k })]),
      ...[undefined, null, {}, [], 'text'].map((r): [string, Delivered] => [`${JSON.stringify(r)} for a record`, { ...good, record: r as unknown as EditionRecord }]),
      ...[undefined, null, {}, [], 'text'].map((t): [string, Delivered] => [`${JSON.stringify(t)} for terms`, { ...good, terms: t as unknown as SaleTerms }]),
      ['terms that were not checked', { ...good, terms: { ...good.terms, edition: String(good.terms.edition) } as unknown as SaleTerms }],
    ];
    for (const [what, d] of records) wrong(`${good.record.datasetId}, ${good.terms.buy}: ${what}`, d);
  }

  // The question and its columns.
  wrong('a column less', under(rows, { fields: FIELDS.slice(1) }));
  wrong('a column of another type', under(rows, { fields: FIELDS.map((f) => (f.name === 'genre' ? { name: 'genre', type: 'number' } : f)) }));
  wrong('an order by a column of another type', under(rows, { fields: FIELDS.map((f) => (f.name === 'rank' ? { name: 'rank', type: 'boolean' } : f)) }));
  wrong('no columns', under(rows, { fields: undefined }));
  wrong('no columns, and no condition that needs one', under(given(sell({ buy: 'rows', where: [], limit: 5 })), { fields: undefined }));
  wrong('rows of a file', under(rows, { kind: 'file' }));
  wrong('a row count in text', { ...rows, terms: { ...rows.terms, rows: '100' } as unknown as SaleTerms });
  // No question, no columns needed.
  assert.ok(checkContent(under(whole, { fields: [] }), H).ok);
});

test('2,000 deliveries with a few bytes changed: always a failure, never an error', () => {
  const edition = editionOf(1, EDITION.lines.slice(0, 60));
  const small = sell({ buy: 'rows', where: [], sort: { field: 'rank', dir: 'asc' }, limit: 25 }, { edition });
  const proof = encodeProof(small.proof!);
  for (let i = 0; i < 2000; i++) {
    // The seller signs whatever it is, so size and fingerprint fit.
    const content = small.content.slice();
    const changedProof = proof.slice();
    const target = i % 2 ? content : changedProof;
    // The content's salt, bytes 1 to 32, may be any.
    let at = below(target.length);
    if (target === changedProof && at >= 1 && at <= 32) at = 0;
    for (let k = 0; k <= below(3); k++) target[(at + k) % target.length] ^= 1 + below(255);
    const d = given(small, { content, proof: changedProof });
    const salt = changedProof.slice(1, 33);
    d.manifest = { ...d.manifest, content: contentHash(content, salt, H) };
    const same = equalBytes(content, small.content) && equalBytes(changedProof.with(0, 1), proof.with(0, 1)) && changedProof[0] === 1;
    assert.equal(checkContent(d, H).ok, same, `${i}: byte ${at} of the ${i % 2 ? 'content' : 'proof'}`);
  }
});

test('the check reads the same proof that the seller wrote', () => {
  const sale = sell(TOP);
  assert.deepEqual(decodeProof(given(sale).proof!).indexes, sale.proof!.indexes);
});

// ---- What it costs ----

test('a content of 100 MB costs no more than its size, whatever is in it', { timeout: 60000 }, () => {
  const one = sell({ buy: 'rows', where: [], limit: 1 });
  const good = given(one);
  const check = (content: Uint8Array, expected: string[]) => {
    // The seller signs whatever it is, so size and fingerprint fit.
    const manifest = { ...good.manifest, bytes: content.length, content: contentHash(content, one.proof!.contentSalt, H) };
    const start = performance.now();
    assert.deepEqual(failuresOf({ ...good, manifest, content }), expected);
    assert.ok(performance.now() - start < 10000, `${Math.round(performance.now() - start)} ms`);
  };
  const size = 104857600;
  check(new Uint8Array(size).fill(10), ['ROW_COUNT']);
  check(new Uint8Array(size).fill(65), ['ROW_UNREADABLE', 'ROW_PROOF']);
});

/** What some code prints that has the folder as `s`, in a program of its own with a heap of that many MB. */
function inSmallHeap(megabytes: number, code: string): string {
  const file = JSON.stringify(path.join(__dirname, '..', 'src', 'sovdata', 'index.ts'));
  const start = `const s = require(${file}); const { createHash } = require('node:crypto');`
    + `const H = { sha256: (b) => new Uint8Array(createHash('sha256').update(b).digest()), blake2b: () => { throw new Error('not used'); } };`;
  // The same loader as this test runs under.
  const r = spawnSync(process.execPath, [...process.execArgv, `--max-old-space-size=${megabytes}`, '-e', start + code], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${r.signal ?? r.status}: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
}

/** Rows that parse to many times their size, and rows that are all sort column. Kept, they would need far more memory. */
test('100 MB in 20,000 rows are checked one row at a time', { timeout: 120000 }, () => {
  const check = (rows: number, row: string) => `
    const rows = ${rows};
    const line = Buffer.from(${row} + '\\n');
    const at = line.indexOf('12345');
    const content = new Uint8Array(line.length * rows);
    for (let i = 0; i < rows; i++) {
      line.write(String(99999 - i), at);
      content.set(line, i * line.length);
    }
    const contentSalt = new Uint8Array(32);
    const edition = { number: 1, date: '2026-12-16', sha256: 'ab'.repeat(32) };
    const record = { datasetId: 'x', kind: 'rows', fields: [{ name: 'n', type: 'string' }], rows, edition };
    const { terms } = s.saleTerms({
      v: 2, dataset: 'x', edition: 1, editionSha256: edition.sha256, buy: 'rows', where: [], sort: { field: 'n', dir: 'desc' }, rows, price: '1', sale: 1, sealTo: 'cd'.repeat(43),
    }, record, H);
    const proof = s.encodeProof({ contentSalt, rowsInEdition: 0, indexes: Array.from({ length: rows }, (_, i) => i), salts: [], hashes: [] });
    const manifest = { bytes: content.length, content: s.contentHash(content, contentSalt, H) };
    const r = s.checkContent({ terms, record, manifest, content, proof }, H);
    console.log(content.length, JSON.stringify(r));`;
  const deep = `'{"n":"12345","a":' + '['.repeat(2550) + ']'.repeat(2550) + '}'`;
  const allSorted = `'{"n":"12345\u0100' + 'x'.repeat(5200) + '"}'`;
  assert.equal(inSmallHeap(96, check(20000, allSorted)), '104320000 {"ok":true,"rows":20000,"failures":[]}');
  // Fewer of these, because reading them takes long.
  assert.equal(inSmallHeap(96, check(4000, deep)), '20476000 {"ok":true,"rows":4000,"failures":[]}');
});
