/**
 * A seller of data and skills for the tests, and what Junction41 says of its catalog. The seller counts, seals and sends with the same functions as a seller's
 * program. The pages have the fields that the real ones have.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blake2b } from '@noble/hashes/blake2b';
import { sharedVerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { readSeller } from '../../src/browser-hire/seller';
import { makeOrder } from '../../src/browser-hire/order';
import type { Sale, SaleItem } from '../../src/browser-hire/sale';
import { checkSaleOrder, hireFrameHash, openPriceQuestion, sealPriceAnswer, buildDeliver, type PriceAnswer, type QuestionParts, type SaleOffered } from '../../src/sealed-hire/index';
import {
  buildTree, checkQuestion, concat, contentHash, encodeProof, fromHex, layerSizes, manifestText, pickRows, proveRows, rowLeaf, saleSize, sealDelivery, sealedSaleTerms, toHex, treeRoot, type Field, type Hashes, type Manifest, type SealedSaleTerms,
} from '../../src/sovdata/index';
import { derive } from './hires';
import { Market } from './market';
import { NOW } from './people';

const sha256 = (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest());
export const H: Hashes = { sha256, blake2b: (b) => blake2b(b, { dkLen: 32, personalization: 'VerusDefaultHash' }) };
const utf8 = (s: string) => new TextEncoder().encode(s);

const FIELDS: Field[] = [{ name: 'rank', type: 'number' }, { name: 'title', type: 'string' }];
export const LINES = Array.from({ length: 40 }, (_, i) => utf8(JSON.stringify({ rank: i + 1, title: `Film ${i + 1}` })));
const withBreaks = (lines: Uint8Array[]) => concat(...lines.flatMap((line) => [line, Uint8Array.of(10)]));
const SALTS = LINES.map((_, i) => sha256(utf8(`salt ${i}`)));
const TREE = buildTree(concat(...LINES.map((line, i) => rowLeaf(line, SALTS[i], H))), H);
const SIZES = layerSizes(LINES.length);
const nodeOf = (layer: number, i: number) => { const at = (SIZES.slice(0, layer).reduce((a, b) => a + b, 0) + i) * 32; return TREE.slice(at, at + 32); };

const SKILL = JSON.parse(readFileSync(join(__dirname, '../../rules/odd/skills/right-at-the-top.json'), 'utf8'));
export const CONTENT: Record<string, Uint8Array> = { movies: withBreaks(LINES), guide: utf8('# A guide\n'), 'tidy-notes': new Uint8Array(Buffer.from(SKILL.zip, 'base64')) };
const shaOf = (id: string) => contentHash(CONTENT[id], null, H);

/** As GET /v1/datasets/:seller/:id and GET /v1/skills/:seller/:id answer. */
export function pageOf(seller: string, id: 'movies' | 'guide' | 'tidy-notes', part: object = {}): SaleItem {
  const all = {
    seller, sellerName: 'sam', brand: null, datasetId: id, title: 'A title', description: 'Some words', rows: 0, bytes: CONTENT[id].length, fields: [], pricing: null, wholePrice: { currency: 'VRSCTEST', amount: '2.5' },
    edition: { number: 3, date: '2026-12-16', sha256: shaOf(id), rowsRoot: null as string | null }, fileName: null, mediaType: null, contractTerms: null, contractTermsHash: null, serviceId: 's-1', catalogState: 'verified', ifBad: null, warning: null,
  };
  const own = {
    movies: { kind: 'rows' as const, rows: LINES.length, fields: FIELDS, pricing: { currency: 'VRSCTEST', amount: '0.001' }, edition: { ...all.edition, rowsRoot: toHex(treeRoot(TREE, LINES.length, H)) } },
    guide: { kind: 'file' as const, fileName: 'guide.md', mediaType: 'text/markdown' },
    'tidy-notes': { kind: 'package' as const, free: false, format: 'skill-md', filesSha256: SKILL.read.filesSha256 as string, fileName: 'tidy-notes.zip', mediaType: 'application/zip', licence: 'MIT', found: { nothing: 0, warnings: 0 } },
  }[id];
  return { ...all, ...own, ...part };
}

export interface Sealed { terms: SealedSaleTerms; parts: Uint8Array[]; stored: Array<{ no: number; bytes: number; sha256: string }>; manifest: Manifest }

export class DataMarket extends Market {
  /** GET /v1/jobs/:id has this for a sale. */
  sale: { deliveryNumber: number } = { deliveryNumber: 1 };

  constructor(name = 'data') {
    super(name);
    this.entry = { name: 'Films and more', description: 'Data', serviceType: 'dataset', price: 0, currency: 'VRSCTEST', status: 'active' };
  }

  read(reads = ['hire-1', 'data-1'], part: Partial<Parameters<typeof readSeller>[0]> = {}) {
    return readSeller({ network: 'verustest', seller: this.seller.id, service: this.entry.name, binding: this.binding(), keys: this.seller.keys, order: this.order({ reads }), seen: null, isMarked: true, now: NOW, ...part });
  }
  /** Ordered with the phone. */
  async orders(sale: Sale): Promise<string> {
    const { line, body } = await makeOrder({ derive, keyNumber: 11, buyer: this.buyer.id, from: this.read(), sale, sovguardToBuyer: null, sovguardToSeller: null, now: NOW });
    this.take(body);
    return line;
  }

  /** The door of the seller's program for a sealed question. */
  async counts(parts: QuestionParts, answer?: PriceAnswer): Promise<string> {
    const { asked, kHire, hash } = await openPriceQuestion(parts, this.seller.id, [this.intake]);
    const read = checkQuestion(asked.question, FIELDS);
    if (!read.ok) throw new Error(read.message);
    const picked = pickRows(LINES, read.question, FIELDS);
    return sealPriceAnswer(answer ?? (picked.length ? { rows: picked.length, bytes: withBreaks(picked.map((p) => p.line)).length, editionSha256: shaOf('movies') } : { code: 'DATASET_NO_ROWS' }), { kHire, hash }, this.random);
  }

  /** The seller's program looks at the whole order before it takes it, and finds the rows in its own copy. */
  override async taken(): Promise<string> {
    const text = await super.taken();
    const count = (terms: SealedSaleTerms) => {
      if (terms.buy === 'whole') return { rows: terms.dataset === 'movies' ? LINES.length : 0, bytes: CONTENT[terms.dataset].length };
      const { buy, where, q, sort, limit } = terms;
      const picked = pickRows(LINES, { buy, where, q, sort, limit }, FIELDS);
      return { rows: picked.length, bytes: withBreaks(picked.map((p) => p.line)).length };
    };
    const records = (['movies', 'guide', 'tidy-notes'] as const).map((id) => pageOf(this.seller.id, id) as unknown as SaleOffered);
    const is = await checkSaleOrder({ line: this.body!.line, order: text, records, count });
    if (!is.ok) throw Object.assign(new Error(`the seller declines: ${is.reason}, ${is.field}`), is);
    return text;
  }

  /** What was ordered, sealed for the address in the terms, and named in a signed message. `content` in the place of the right one. */
  async seals({ content, manifest: more = {}, text }: { content?: Uint8Array; manifest?: Partial<Manifest>; text: string }): Promise<Sealed> {
    const id = JSON.parse(text).dataset as 'movies' | 'guide' | 'tidy-notes';
    const page = pageOf(this.seller.id, id);
    const read = sealedSaleTerms(JSON.parse(text), page as never, H);
    if (!read.ok) throw new Error(read.message);
    const { terms, hash } = read;
    let [bought, proof, salt] = [content ?? CONTENT[id], undefined as Uint8Array | undefined, null as Uint8Array | null];
    if (terms.buy === 'rows') {
      const { buy, where, q, sort, limit } = terms;
      const picked = pickRows(LINES, { buy, where, q, sort, limit }, FIELDS);
      const rows = picked.map((p) => p.index);
      const inOrder = [...rows].sort((a, b) => a - b);
      bought = content ?? withBreaks(picked.map((p) => p.line));
      salt = sha256(utf8('salt of the content'));
      proof = encodeProof({ contentSalt: salt, rowsInEdition: LINES.length, indexes: rows, salts: rows.map((i) => SALTS[i]), hashes: proveRows(nodeOf, LINES.length, inOrder, H) });
    }
    const { parts, list } = sealDelivery(await sharedVerusLib(), { address: fromHex(terms.sealTo), content: bought, proof }, H);
    const size = saleSize(terms, page);
    const manifest: Manifest = {
      v: 1, job: this.ref, terms: hash, dataset: terms.dataset, edition: terms.edition, editionSha256: terms.editionSha256, buy: terms.buy, sealTo: terms.sealTo, ...size, content: terms.buy === 'whole' ? terms.editionSha256 : contentHash(bought, salt, H), parts: list, ...more,
    };
    await this.sends(manifestText(manifest));
    return { terms, manifest, parts, stored: list.map(({ bytes, sha256: hashOfPart }, i) => ({ no: i + 1, bytes, sha256: hashOfPart })) };
  }
  /** These words as the delivery, signed. The hire waits for its payment. */
  async sends(words: string): Promise<void> {
    const { frame, hash } = await this.frames.seal('delivery', words, { manifest: null });
    await this.post(frame);
    const line = buildDeliver({ ref: this.ref, delivery: hash, ts: this.now });
    this.delivered = { text: line, signature: this.seller.program(line) };
    if (hireFrameHash(frame) !== hash) throw new Error('another message');
  }

  /** The payment is confirmed, and Junction41 gives the parts out. */
  released(): void { this.payment = { ...this.payment, verified: true, status: 'confirmed' }; this.status = 'delivered'; }
  override job(part = {}) { return super.job({ sale: this.sale, ...part }); }
}
