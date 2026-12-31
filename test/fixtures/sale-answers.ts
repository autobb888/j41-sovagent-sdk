/**
 * What Junction41 answers about a sale, as its own tests expect it (junction41 repo: test/api/datasets.test.ts,
 * dataset-price.test.ts, dataset-sale-hire.test.ts, sealed-parts.pg.test.ts). client-sales.test.ts compiles this file: a
 * key that the backend sends and the type doesn't have is an error here, and so is one that the type promises and the
 * backend doesn't send.
 */
import { aSignature } from '../helpers/a-signature';
import type { CreatedJob, CreateJobData, DatasetEdition, DatasetPrice, DatasetView, EditionRecord, Job, SaleDeclineReason, SaleStage, SaleView, SealedDelivery, SkillEdition, StoredSealedPart } from '../../src/index.js';

const VIEW = (id: string): DatasetView & { edition: object } => ({
  seller: 'iGo1denSe11erAAAAAAAAAAAAAAAAAAAA', sellerName: 'Orchard', datasetId: id, title: `Title ${id}`, description: 'd', kind: 'rows', rows: 12, bytes: 3400,
  fields: [{ name: 'color', type: 'enum', values: ['red'] }], pricing: { currency: 'VRSC', amount: '0.001' }, wholePrice: { currency: 'VRSC', amount: '25.5' },
  edition: { number: 3, date: '2026-12-01', sha256: 'e'.repeat(64), rowsRoot: 'f'.repeat(64) }, fileName: null, mediaType: null,
  contractTerms: null, contractTermsHash: null, serviceId: 'svc-ds', catalogState: 'verified',
});

const ROWS: DatasetView = VIEW('a');
const WHOLE: DatasetView = { ...VIEW('whole'), pricing: null };
const BOOK: DatasetView = {
  ...VIEW('book'), kind: 'file', fields: [], rows: 0, pricing: null, edition: { ...VIEW('book').edition, rowsRoot: null }, fileName: 'guide.pdf', mediaType: 'application/pdf',
};
const DEFAULT: DatasetView = { ...VIEW('default'), wholePrice: null, edition: null, catalogState: 'legacy' };
export const DATASETS = [ROWS, WHOLE, BOOK, DEFAULT];

export const PRICE: DatasetPrice = {
  edition: 3, editionSha256: 'f295189c7f9627cde120ad33668a3822e7c7187456bdda4601351631b0fd688b', buy: 'rows', rows: 2, bytes: 96, price: '0.001', amount: '0.002', fee: '0.0001', currency: 'VRSCTEST',
  questionHash: 'a1'.repeat(32),
};

const HIRED: SaleView = {
  stage: 'hired', sale: 1734330000, sealTo: 'cd'.repeat(43), edition: 3, editionSha256: 'ab'.repeat(32), buy: 'rows', rows: 100, bytes: 5000, price: '0.001',
  hire: { text: 'J41-JOB|...', signature: 'sig', form: 'signmessage' }, manifestHash: null, answerBy: '2026-12-17T00:00:00.000Z', sealedAt: null, payBy: null, payUntil: null, releasedAt: null, partsExpireAt: null,
  partsDeletedAt: null, declineReason: null, declineNote: null, deliveryNumber: 0, check: null, deliverAgainBy: null, disputeAnswer: null,
  ifBad: { sendAgainHours: 24, refundPercent: 100, text: 'If the data is wrong, the seller sends it again within 24 hours, or owes the price back.' },
};
const RELEASED: SaleView = {
  ...HIRED, hire: { ...HIRED.hire!, form: 'signdata' }, stage: 'released', manifestHash: 'f'.repeat(64), sealedAt: '2026-12-16T01:00:00.000Z', payBy: '2026-12-16T02:00:00.000Z',
  releasedAt: '2026-12-16T03:00:00.000Z', partsExpireAt: '2026-12-16T04:00:00.000Z', declineReason: 'other', declineNote: 'It is older than 8 days.', deliveryNumber: 2,
  check: { status: 'failed', codes: ['ROW_PROOF'], details: ["The seller's proof is wrong: it doesn't show that these rows were in edition 3."], checkedAt: '2026-12-16T05:00:00.000Z' },
  answerBy: null, deliverAgainBy: '2026-12-17T05:00:00.000Z', disputeAnswer: { action: 'refund', refundPercent: 100 },
};
/** A sealed one: Junction41 can't say what was bought. */
export const SEALED_SALE: SaleView = {
  ...HIRED, stage: 'sealed', sale: null, sealTo: null, edition: null, editionSha256: null, kind: null, buy: null, rows: null, bytes: null, price: null, hire: null, deliveryNumber: 1,
};
export const SALES = [HIRED, RELEASED, SEALED_SALE];
export const STAGES: Record<SaleStage, true> = { hired: true, sealed: true, released: true, declined: true, unanswered: true, expired: true, closed: true };
export const REASONS: Record<SaleDeclineReason, true> = {
  terms_invalid: true, signature_invalid: true, edition_gone: true, count_differs: true, address_unusable: true, too_large: true, seller_cannot_sell: true,
  invite_only: true, no_time: true, not_mine: true, other: true,
};

const job = {
  id: 'job-open', jobHash: 'h', status: 'requested' as const, buyerVerusId: 'iBuyer', sellerVerusId: 'iSeller', description: 'd', amount: 0.1, currency: 'VRSCTEST', createdAt: '', updatedAt: '',
  payment: { address: null, txid: null, verified: false, platformFeeTxid: null, platformFeeVerified: false },
};
export const JOB: Job = { ...job, sale: HIRED };
export const OTHER_JOB: Job = { ...job, sale: null };
/** 200: the buyer has asked for exactly this already, and gets that hire. 201 has no `existing`. */
export const OPEN_ALREADY: CreatedJob = { ...JOB, existing: true };
export const NEW: CreatedJob = JOB;

/** What a buyer sends to POST /v1/jobs for rows of a dataset (dataset-sale-hire.test.ts). */
export const ORDER = {
  sellerVerusId: 'iSeller', description: 'Rows of movies', amount: 0.1, currency: 'VRSCTEST', serviceId: 'svc-ds', paymentTerms: 'prepay', fee: 0.005, timestamp: 1_765_900_000, signature: aSignature(),
  datasetTerms: {
    v: 2, dataset: 'movies', edition: 3, editionSha256: 'ab'.repeat(32), buy: 'rows', where: [{ field: 'genre', op: 'in', value: ['Sci-Fi'] }], limit: 100, rows: 100, price: '0.001', sale: 7,
    sealTo: 'cd'.repeat(43),
  },
} satisfies CreateJobData;
/** Any other hire has no such terms. */
export const HIRE: CreateJobData = { sellerVerusId: 'iSeller', description: 'A translation', amount: 1, timestamp: 1_765_900_000, signature: aSignature() };

export const DELIVERY: SealedDelivery = {
  deliveryNumber: 1, manifest: { v: 1, b: 1, a: [1, 2] }, manifestHash: 'm'.repeat(64), signature: 'sig', signedAt: 1_765_900_000,
  parts: [{ no: 1, bytes: 300, sha256: 'a'.repeat(64) }, { no: 2, bytes: 40, sha256: 'b'.repeat(64) }], releasedAt: null, partsExpireAt: null,
};
export const PAID: SealedDelivery = { ...DELIVERY, releasedAt: '2026-12-16T03:00:00.000Z', partsExpireAt: '2026-12-23T03:00:00.000Z' };
/** Of a sealed sale: only the parts. */
export const SEALED_DELIVERY: SealedDelivery = { ...DELIVERY, manifest: null, manifestHash: null, signature: null, signedAt: null };
/** GET /v1/datasets/:seller/:datasetId?edition= */
export const EDITION: DatasetEdition = {
  sellerVerusId: 'i1', datasetId: 'na/movies', kind: 'rows', fields: [{ name: 'rank', type: 'number' }], rows: 12, bytes: 3400, edition: { number: 3, date: '2026-12-01', sha256: 'e'.repeat(64), rowsRoot: 'f'.repeat(64) }, fileName: null, mediaType: null,
};
/** Both are what a sealed sale is held against. */
export const RECORDS = (skill: SkillEdition): EditionRecord[] => [EDITION, skill];
export const STORED: StoredSealedPart = { deliveryNumber: 1, no: 2, bytes: 1000, sha256: 'a'.repeat(64) };
