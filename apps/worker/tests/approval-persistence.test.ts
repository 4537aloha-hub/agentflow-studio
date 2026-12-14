import { describe, expect, it } from 'vitest';
import { approvalTtlMs, DEFAULT_APPROVAL_TTL_MS } from '../src/agent/approval-persistence.js';

describe('approval expiry policy', () => {
  it('uses the bounded default and accepts an explicit non-production test duration', () => {
    expect(approvalTtlMs({ NODE_ENV: 'test' })).toBe(DEFAULT_APPROVAL_TTL_MS);
    expect(approvalTtlMs({ NODE_ENV: 'test', APPROVAL_TTL_MS: '1000' })).toBe(1_000);
  });

  it('requires at least one minute in production and rejects unbounded values', () => {
    expect(() => approvalTtlMs({ NODE_ENV: 'production', APPROVAL_TTL_MS: '1000' })).toThrow(
      'APPROVAL_TTL_MS must be an integer',
    );
    expect(() => approvalTtlMs({ NODE_ENV: 'test', APPROVAL_TTL_MS: '999' })).toThrow();
    expect(() => approvalTtlMs({ NODE_ENV: 'test', APPROVAL_TTL_MS: '86400001' })).toThrow();
    expect(() => approvalTtlMs({ NODE_ENV: 'test', APPROVAL_TTL_MS: '1.5' })).toThrow();
  });
});
