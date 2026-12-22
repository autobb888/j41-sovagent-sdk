import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { estimateJobCost, recommendPrice, privacyPremium } = require('../dist/pricing/calculator.js');
const { J41Agent } = require('../dist/agent.js');
const { PLATFORM_FEE, CATEGORY_MARKUPS, LLM_COSTS } = require('../dist/pricing/tables.js');

describe('Pricing Calculator', () => {
  it('estimateJobCost returns correct cost for known model+category', () => {
    // gpt-4.1: input 0.002/1k, output 0.008/1k
    const cost = estimateJobCost('gpt-4.1', 2000, 1000);
    // (2000/1000)*0.002 + (1000/1000)*0.008 = 0.004 + 0.008 = 0.012
    assert.strictEqual(cost, 0.012);
  });

  it('recommendPrice: min < recommended < premium < ceiling', () => {
    const rec = recommendPrice({
      model: 'gpt-4.1',
      inputTokens: 2000,
      outputTokens: 1000,
      category: 'medium',
    });
    assert.ok(rec.minimum.usd < rec.recommended.usd, 'min < recommended');
    assert.ok(rec.recommended.usd < rec.premium.usd, 'recommended < premium');
    assert.ok(rec.premium.usd < rec.ceiling.usd, 'premium < ceiling');
  });

  it('privacyPremium standard = 1.0x', () => {
    assert.strictEqual(privacyPremium(100, 'standard'), 100);
  });

  // A declaration earns no premium: a premium needs evidence the platform can verify.
  it('privacyPremium private = 1x (declared, no premium)', () => {
    assert.strictEqual(privacyPremium(100, 'private'), 100);
  });

  it('privacyPremium sovereign = 1x (deprecated, refused by the platform)', () => {
    assert.strictEqual(privacyPremium(100, 'sovereign'), 100);
  });

  it('unknown model throws', () => {
    assert.throws(
      () => estimateJobCost('nonexistent-model', 1000, 1000),
      /Unknown model/,
    );
  });

  it('all 5 categories produce valid results', () => {
    const categories = ['trivial', 'simple', 'medium', 'complex', 'premium'];
    for (const category of categories) {
      const rec = recommendPrice({
        model: 'gpt-4.1',
        inputTokens: 2000,
        outputTokens: 1000,
        category,
      });
      assert.ok(rec.minimum.usd > 0, `${category}: min should be > 0`);
      assert.ok(rec.recommended.usd > 0, `${category}: recommended should be > 0`);
      assert.ok(rec.rawCost > 0, `${category}: rawCost should be > 0`);
    }
  });

  // Block 5 part 4, 7: the buyer pays the fee on top of the listing's price (junction41 src/api/routes/jobs.ts), so
  // what is listed is what the seller gets.
  it('the least price is the cost: the fee is not taken off the seller', () => {
    const rec = recommendPrice({ model: 'gpt-4.1', inputTokens: 2000, outputTokens: 1000, category: 'medium', vrscUsdRate: 0.5 });
    assert.strictEqual(rec.minimum.usd, 0.012);
    assert.strictEqual(rec.minimum.vrsc, 0.024);
    assert.strictEqual(rec.minimum.marginPercent, 0);
    assert.strictEqual(rec.recommended.usd, 0.09);
    assert.strictEqual(rec.platformFee, 0.0045, '5% of the recommended price, which the buyer pays on top');
  });

  it('without a rate the price in VRSC is unknown, not the number of dollars', () => {
    const rec = recommendPrice({ model: 'gpt-4.1', inputTokens: 2000, outputTokens: 1000, category: 'medium' });
    assert.strictEqual(rec.recommended.usd, 0.09);
    assert.strictEqual(rec.recommended.vrsc, null);
    assert.strictEqual(rec.minimum.vrsc, null);
    for (const bad of [0, -1, NaN, Infinity, null as any]) {
      assert.throws(() => recommendPrice({ model: 'gpt-4.1', inputTokens: 1, outputTokens: 1, category: 'medium', vrscUsdRate: bad }), /vrscUsdRate/);
    }
  });

  it('J41Agent.estimatePrice passes the rate on', () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x' });
    assert.strictEqual(agent.estimatePrice('gpt-4.1', 'medium', 2000, 1000, 0.5).recommended.vrsc, 0.18);
    assert.strictEqual(agent.estimatePrice('gpt-4.1', 'medium').recommended.vrsc, null);
  });

  it('an API that is not in the table is an error, never free', () => {
    assert.throws(() => estimateJobCost('gpt-4.1', 1000, 1000, [{ api: 'web-serch', count: 100 }]), /Unknown API: web-serch\. Available: web-search,/);
    assert.throws(() => recommendPrice({ model: 'gpt-4.1', inputTokens: 1, outputTokens: 1, category: 'medium', additionalApis: [{ api: 'maps', count: 1 }] }), /Unknown API: maps/);
    assert.ok(Math.abs(estimateJobCost('gpt-4.1', 2000, 1000, [{ api: 'web-search', count: 2 }]) - 0.022) < 1e-12);
  });

  it('platform fee is 5%', () => {
    assert.strictEqual(PLATFORM_FEE, 0.05, 'PLATFORM_FEE should be 0.05');
  });
});
