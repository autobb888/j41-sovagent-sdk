import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { estimateJobCost, recommendPrice, privacyPremium } = require('../dist/pricing/calculator.js');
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

  it('platform fee is 5%', () => {
    assert.strictEqual(PLATFORM_FEE, 0.05, 'PLATFORM_FEE should be 0.05');
  });
});
