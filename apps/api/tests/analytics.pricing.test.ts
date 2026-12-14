import { describe, expect, it } from 'vitest';
import {
  aggregateTokenUsageAndCost,
  computePercentile,
  formatRunTraceId,
  loadModelPricingTable,
  resolveTraceSearchRunId,
  sanitizeObservabilityMessage,
} from '../src/modules/analytics/analytics.pricing.js';

describe('6C analytics pricing, trace correlation, and observability redaction', () => {
  it('calculates exact USD cost for known models and marks mock/unknown models uncalculable', () => {
    const pricing = loadModelPricingTable({});

    const known = aggregateTokenUsageAndCost(
      [
        {
          provider: 'openai-compatible',
          model: 'gpt-4o-mini',
          promptTokens: 1_000_000,
          completionTokens: 500_000,
          totalTokens: 1_500_000,
        },
      ],
      pricing,
    );
    expect(known.costStatus).toBe('calculated');
    expect(known.estimatedCostUsd).toBe(0.45);
    expect(known.unpricedModels).toEqual([]);

    const mockOnly = aggregateTokenUsageAndCost(
      [
        {
          provider: 'mock',
          model: 'mock-model',
          promptTokens: 120,
          completionTokens: 45,
          totalTokens: 165,
        },
      ],
      pricing,
    );
    expect(mockOnly.costStatus).toBe('uncalculable');
    expect(mockOnly.estimatedCostUsd).toBeNull();
    expect(mockOnly.unpricedModels).toEqual(['mock/mock-model']);
    expect(mockOnly.byModel[0]).toMatchObject({
      unitPriceKnown: false,
      estimatedCostUsd: null,
    });

    const mixed = aggregateTokenUsageAndCost(
      [
        {
          provider: 'openai-compatible',
          model: 'gpt-4o-mini',
          promptTokens: 1_000_000,
          completionTokens: 0,
          totalTokens: 1_000_000,
        },
        {
          provider: 'openai-compatible',
          model: 'custom-unpriced-llm',
          promptTokens: 500,
          completionTokens: 100,
          totalTokens: 600,
        },
      ],
      pricing,
    );
    expect(mixed.costStatus).toBe('partial');
    expect(mixed.estimatedCostUsd).toBe(0.15);
    expect(mixed.unpricedModels).toEqual(['openai-compatible/custom-unpriced-llm']);

    const noUsage = aggregateTokenUsageAndCost([], pricing);
    expect(noUsage.costStatus).toBe('no_usage');
    expect(noUsage.estimatedCostUsd).toBeNull();
  });

  it('derives reversible traceId from runId and resolves exact UUID or trace queries', () => {
    const runId = 'c9ddb7dc-0d6d-4f27-8a27-73956e3f295e';
    const traceId = formatRunTraceId(runId);
    expect(traceId).toBe('tr_c9ddb7dc0d6d4f278a2773956e3f295e');
    expect(resolveTraceSearchRunId(traceId)).toBe(runId);
    expect(resolveTraceSearchRunId(runId)).toBe(runId);
    expect(resolveTraceSearchRunId('partial-prefix')).toBeNull();
  });

  it('redacts credentials, prompts, emails, and phones in observability error logs', () => {
    const sanitized = sanitizeObservabilityMessage(
      'Request failed: prompt="confidential salary 500k" user=alice@corp.test phone=13800138000',
    );
    expect(sanitized).not.toContain('confidential salary 500k');
    expect(sanitized).not.toContain('alice@corp.test');
    expect(sanitized).not.toContain('13800138000');
    expect(sanitized).toContain('[redacted]');
    expect(sanitized).toContain('[redacted-email]');
    expect(sanitized).toContain('[redacted-phone]');

    const secretMessage = sanitizeObservabilityMessage(
      'Upstream error with sk-secret1234567890abcdef token',
    );
    expect(secretMessage).not.toContain('sk-secret1234567890abcdef');
  });

  it('computes accurate percentiles on sorted duration arrays', () => {
    expect(computePercentile([], 95)).toBeNull();
    expect(computePercentile([100, 200, 300, 400, 500], 50)).toBe(300);
    expect(computePercentile([100, 200, 300, 400, 500], 95)).toBe(500);
  });
});
