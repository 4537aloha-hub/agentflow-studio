import { describe, expect, it } from 'vitest';
import { containsRunCredentials, redactRunData } from '@agentflow/shared-types';

describe('run data credential scanning', () => {
  it('allows numeric model token limits and usage without allowing string credentials', () => {
    const usage = {
      maxTokens: 256,
      tokenBudget: 2048,
      totalTokens: 12,
      promptTokens: 8,
      completionTokens: 4,
    };
    expect(containsRunCredentials(usage)).toBe(false);
    expect(redactRunData(usage)).toEqual(usage);

    const invalidLimit = { maxTokens: 'Bearer secret-value' };
    expect(containsRunCredentials(invalidLimit)).toBe(true);
    expect(redactRunData(invalidLimit)).toEqual({ maxTokens: '[redacted]' });
  });

  it('continues rejecting actual credentials and secrets embedded in text', () => {
    expect(containsRunCredentials({ accessToken: 'sensitive-value' })).toBe(true);
    expect(containsRunCredentials({ prompt: 'Use this Bearer abc.def.ghi' })).toBe(true);
  });
});
