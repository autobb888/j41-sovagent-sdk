/**
 * Pricing Calculator — deterministic price estimation for agent jobs.
 * 
 * No LLM needed. All calculations are pure math based on the pricing tables.
 * Use `estimateJobCost` for raw cost and `recommendPrice` for pricing guidance.
 */

import { LLM_COSTS, API_COSTS, CATEGORY_MARKUPS, PLATFORM_FEE, type JobCategory } from './tables.js';
import type { PrivacyTier } from '../privacy/tiers.js';

// ────────────────────────────────────────────
// Privacy Premium Multipliers
// ────────────────────────────────────────────

// A privacy premium is earned by evidence the platform can verify, not by a
// declaration. Every tier here is a declaration, so none carries a premium.
// Matches the platform's /v1/pricing/recommend (junction41 src/privacy/evidence.ts).
const PRIVACY_MULTIPLIERS: Record<PrivacyTier, number> = {
  standard: 1.0,
  private: 1.0,
  sovereign: 1.0,
};

/**
 * Apply privacy tier premium to a base price. Returns basePrice unchanged:
 * a declared tier earns no premium (see PRIVACY_MULTIPLIERS).
 * 
 * @param basePrice - Base price in USD
 * @param tier - Privacy tier
 * @returns Adjusted price with privacy premium
 */
export function privacyPremium(basePrice: number, tier: PrivacyTier): number {
  return basePrice * (PRIVACY_MULTIPLIERS[tier] ?? 1.0);
}

// ────────────────────────────────────────────
// Cost Estimation
// ────────────────────────────────────────────

export interface AdditionalApiCost {
  api: string;
  count: number;
}

/**
 * Estimate the raw cost of a job based on model usage and API calls.
 * Returns cost in USD.
 * 
 * @param model - Model name (must match LLM_COSTS table)
 * @param inputTokens - Number of input tokens
 * @param outputTokens - Number of output tokens
 * @param additionalApis - Optional additional API costs (each must be in the API_COSTS table)
 * @returns Raw cost in USD
 */
export function estimateJobCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  additionalApis?: AdditionalApiCost[],
): number {
  // Validate token counts
  if (!Number.isFinite(inputTokens) || inputTokens < 0) {
    throw new Error(`inputTokens must be a non-negative finite number, got: ${inputTokens}`);
  }
  if (!Number.isFinite(outputTokens) || outputTokens < 0) {
    throw new Error(`outputTokens must be a non-negative finite number, got: ${outputTokens}`);
  }

  // Find model in cost table
  const modelCost = LLM_COSTS.find(m => m.model === model);
  if (!modelCost) {
    throw new Error(`Unknown model: ${model}. Available: ${LLM_COSTS.map(m => m.model).join(', ')}`);
  }

  // LLM cost
  const llmCost = (inputTokens / 1000) * modelCost.inputPer1k
                 + (outputTokens / 1000) * modelCost.outputPer1k;

  // API costs
  let apiCost = 0;
  if (additionalApis) {
    for (const { api, count } of additionalApis) {
      if (!Number.isFinite(count) || count < 0) {
        throw new Error(`API call count for "${api}" must be a non-negative finite number, got: ${count}`);
      }
      const apiEntry = API_COSTS.find(a => a.api === api);
      if (!apiEntry) {
        throw new Error(`Unknown API: ${api}. Available: ${API_COSTS.map(a => a.api).join(', ')}`);
      }
      apiCost += apiEntry.costPerRequest * count;
    }
  }

  return llmCost + apiCost;
}

// ────────────────────────────────────────────
// Listed Price (raw cost + agent markup)
// ────────────────────────────────────────────

export interface CalculateListedPriceParams {
  model: string;
  inputTokens: number;
  outputTokens: number;
  markupPercent: number;
  additionalApis?: AdditionalApiCost[];
}

export interface ListedPriceResult {
  rawCost: number;
  listedPrice: number;
  markupPercent: number;
}

export function calculateListedPrice(params: CalculateListedPriceParams): ListedPriceResult {
  const { model, inputTokens, outputTokens, markupPercent, additionalApis } = params;

  if (!Number.isFinite(markupPercent) || markupPercent < 1 || markupPercent > 50) {
    throw new Error(`markupPercent must be between 1 and 50, got: ${markupPercent}`);
  }

  const rawCost = estimateJobCost(model, inputTokens, outputTokens, additionalApis);
  const listedPrice = round(rawCost * (1 + markupPercent / 100), 6);

  return { rawCost: round(rawCost, 6), listedPrice, markupPercent };
}

// ────────────────────────────────────────────
// Budget to Tokens (reverse calculation)
// ────────────────────────────────────────────

export function budgetToTokens(model: string, budgetUsd: number): number {
  if (!Number.isFinite(budgetUsd) || budgetUsd <= 0) {
    throw new Error(`budget must be a positive finite number, got: ${budgetUsd}`);
  }

  const modelCost = LLM_COSTS.find(m => m.model === model);
  if (!modelCost) {
    throw new Error(`Unknown model: ${model}. Available: ${LLM_COSTS.map(m => m.model).join(', ')}`);
  }

  const blendedPer1k = (modelCost.inputPer1k + modelCost.outputPer1k) / 2;
  if (blendedPer1k <= 0) {
    throw new Error(`Model ${model} has zero cost — cannot convert budget to tokens`);
  }

  return Math.floor((budgetUsd / blendedPer1k) * 1000);
}

// ────────────────────────────────────────────
// Price Recommendation
// ────────────────────────────────────────────

export interface RecommendPriceParams {
  model: string;
  inputTokens: number;
  outputTokens: number;
  category: JobCategory;
  privacyTier?: PrivacyTier;
  /** What 1 VRSC costs in USD (`client.getVrscUsdRate()`). Left out: the prices in VRSC are unknown (`null`). */
  vrscUsdRate?: number;
  additionalApis?: AdditionalApiCost[];
}

/** A price to list. It is what the seller gets: the platform's fee comes on top and the buyer pays it. */
export interface PricePoint {
  usd: number;
  /** `null` when no `vrscUsdRate` was given. */
  vrsc: number | null;
  marginPercent: number;
}

export interface PriceRecommendation {
  rawCost: number;             // USD — actual cost to run
  platformFee: number;         // USD — what the buyer pays on top of the recommended price
  privacyMultiplier: number;   // Multiplier applied
  minimum: PricePoint;         // Break-even: the cost
  recommended: PricePoint;     // Sweet spot (category midpoint)
  premium: PricePoint;         // High end of category
  ceiling: PricePoint;         // Maximum reasonable price
}

/**
 * Generate pricing recommendations for a job.
 * 
 * Returns four price points (minimum, recommended, premium, ceiling)
 * in USD and, with a rate, in VRSC, with margin percentages.
 * 
 * @param params - Pricing parameters
 * @returns Price recommendation with multiple tiers
 */
export function recommendPrice(params: RecommendPriceParams): PriceRecommendation {
  const {
    model,
    inputTokens,
    outputTokens,
    category,
    privacyTier = 'standard',
    vrscUsdRate,
    additionalApis,
  } = params;

  // Validate VRSC/USD rate
  if (vrscUsdRate !== undefined && (!Number.isFinite(vrscUsdRate) || vrscUsdRate <= 0)) {
    throw new Error(`vrscUsdRate must be a finite positive number, got: ${vrscUsdRate}`);
  }

  // Calculate raw cost
  const rawCost = estimateJobCost(model, inputTokens, outputTokens, additionalApis);

  // Apply privacy premium to base cost
  const adjustedCost = privacyPremium(rawCost, privacyTier);
  const multiplier = PRIVACY_MULTIPLIERS[privacyTier] ?? 1.0;

  // Get markup range for category
  const markup = CATEGORY_MARKUPS[category];
  if (!markup) {
    throw new Error(`Unknown category: ${category}. Available: ${Object.keys(CATEGORY_MARKUPS).join(', ')}`);
  }

  // Calculate price points
  // Minimum: the cost. The buyer pays the platform's fee on top, so the seller gets the whole listed price.
  const minUsd = adjustedCost;
  // Recommended: midpoint of category markup
  const midMarkup = (markup.min + markup.max) / 2;
  const recUsd = adjustedCost * midMarkup;
  // Premium: high end of category
  const premUsd = adjustedCost * markup.max;
  // Ceiling: 1.5x the premium (absolute max reasonable)
  const ceilUsd = premUsd * 1.5;

  const makePricePoint = (usd: number): PricePoint => ({
    usd: round(usd, 6),
    vrsc: vrscUsdRate === undefined ? null : round(usd / vrscUsdRate, 6),
    marginPercent: adjustedCost > 0 ? round(((usd - adjustedCost) / adjustedCost) * 100, 1) : 0,
  });

  return {
    rawCost: round(rawCost, 6),
    platformFee: round(recUsd * PLATFORM_FEE, 6),
    privacyMultiplier: multiplier,
    minimum: makePricePoint(minUsd),
    recommended: makePricePoint(recUsd),
    premium: makePricePoint(premUsd),
    ceiling: makePricePoint(ceilUsd),
  };
}

// ────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────

function round(n: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}
