/**
 * Stage 1B Task 1: the standing-access terms a listing carries, parsed and hashed exactly as the backend does.
 * test/fixtures/contract-terms-goldens.json is shared with the backend (test/fixtures/, same bytes). Its expected
 * objects and hashes come from an independent canonicaliser, not from either implementation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseContractTerms, termsHash, SUPPORTED_TOKENIZERS, type ContractTerms } from '../src/contracts/terms.js';

const raw = readFileSync(join(__dirname, 'fixtures', 'contract-terms-goldens.json'));
const golden = JSON.parse(raw.toString('utf8')) as {
  cases: { name: string; kind: string; raw: unknown; expected: ContractTerms | null; termsHash: string | null }[];
};

// Stage 2B Task 1: the backend's test/fixtures/contract-terms-goldens.json is the same bytes (its terms.test.ts pins the
// same sha256). New cases are appended by the backend's test/fixtures/contract-goldens-2b.py; existing ones never change.
test('the shared fixture is the backend\'s', () => {
  assert.equal(createHash('sha256').update(raw).digest('hex'), 'a18f69584bfe437480b9ed38b234a3b8682b56dd9d3544d37a0e0dc89c0e54f1');
});

test('stage 2B: the data terms goldens are present (per_request, metered_term, pass; unit query, no tokenizer)', () => {
  const data = golden.cases.filter((c) => c.kind === 'data' && c.expected !== null);
  for (const mode of ['per_request', 'metered_term', 'pass'] as const) {
    const c = data.find((d) => d.expected!.modes.length === 1 && d.expected!.modes[0] === mode);
    assert.ok(c, `no data golden for ${mode}`);
    assert.equal(c!.expected!.unit, 'query');
    assert.equal(c!.expected!.tokenizer, null);
  }
});

for (const c of golden.cases) {
  test(`golden: ${c.name}`, () => {
    const parsed = parseContractTerms(c.raw, c.kind as any);
    assert.deepEqual(parsed, c.expected);
    if (parsed) assert.equal(termsHash(parsed), c.termsHash);
  });
}

test('the first supported tokenizer is j41-utf8-4', () => {
  assert.deepEqual([...SUPPORTED_TOKENIZERS], ['j41-utf8-4']);
});

test('a malformed entry never throws', () => {
  const junk: unknown[] = [undefined, 0, true, {}, { modes: 'pass' }, { modes: [1] }, { modes: ['pass'], termOptions: 'x' },
    { modes: ['pass'], termOptions: [null] }, { modes: ['pass'], capacity: [] }, { modes: ['pass'], fairUse: 7 },
    { modes: ['per_request'], unitPrice: {} }, { modes: ['per_request'], unitPrice: Infinity }, { modes: ['per_request'], unitPrice: NaN }];
  for (const raw of junk) assert.doesNotThrow(() => parseContractTerms(raw, 'model'));
});

test('termsHash changes when any single field changes', () => {
  const base = golden.cases[0].expected as ContractTerms;
  const variants: ContractTerms[] = [
    { ...base, modes: ['pass'] },
    { ...base, unit: 'query' },
    { ...base, unitPrice: '0.0002' },
    { ...base, termOptions: [{ days: 2, passPrice: '1' }, { days: 30, passPrice: '20' }] },
    { ...base, termOptions: [{ days: 1, passPrice: '1.5' }, { days: 30, passPrice: '20' }] },
    { ...base, fairUse: { ...base.fairUse, rps: 3 } },
    { ...base, fairUse: { ...base.fairUse, concurrent: 3 } },
    { ...base, fairUse: { ...base.fairUse, dailyUnits: 1 } },
    { ...base, capacity: { ...base.capacity, maxContracts: 11 } },
    { ...base, capacity: { ...base.capacity, maxConcurrent: 9 } },
    { ...base, uptimeTarget: 96 },
    { ...base, minDeposit: '6' },
    { ...base, tokenizer: null },
  ];
  const seen = new Set([termsHash(base)]);
  for (const v of variants) {
    const h = termsHash(v);
    assert.ok(!seen.has(h), `variant ${JSON.stringify(v)} collides`);
    seen.add(h);
  }
});

test('the parsed prices are always decimal strings', () => {
  const t = parseContractTerms({ modes: ['metered_term'], unitPrice: 0.1, minDeposit: 2, termOptions: [{ days: 1 }],
    capacity: { maxContracts: 1, maxConcurrent: 1 }, tokenizer: 'j41-utf8-4' }, 'model');
  assert.ok(t);
  assert.equal(t!.unitPrice, '0.1');
  assert.equal(t!.minDeposit, '2');
  assert.equal(t!.termOptions[0].passPrice, '0');
});
