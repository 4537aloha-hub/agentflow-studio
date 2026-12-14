import { describe, expect, it } from 'vitest';
import {
  deriveDefaultSlug,
  deriveInputFieldsFromSchema,
  extractBearerJwt,
  extractPublishedAppApiToken,
  generatePublishedAppToken,
  hashPublishedAppToken,
  InMemoryMinuteRateLimiter,
} from '../src/modules/published-apps/published-apps.security.js';

describe('6B published app token, schema derivation, and rate limiter', () => {
  it('generates prefixed tokens and deterministic SHA-256 hashes without exposing secrets in prefix', () => {
    const first = generatePublishedAppToken();
    const second = generatePublishedAppToken();
    expect(first.plainToken).toMatch(/^af_app_[0-9a-f]{48}$/);
    expect(first.plainToken).not.toBe(second.plainToken);
    expect(first.tokenPrefix).toBe(first.plainToken.slice(0, 15));
    expect(first.tokenHash).toBe(hashPublishedAppToken(first.plainToken));
    expect(first.tokenHash).toHaveLength(64);
  });

  it('distinguishes published app API tokens from standard JWT bearer tokens', () => {
    const appToken = 'af_app_0123456789abcdef0123456789abcdef0123456789abcdef';
    expect(extractPublishedAppApiToken({ 'x-api-key': appToken })).toBe(appToken);
    expect(extractPublishedAppApiToken({ authorization: `Bearer ${appToken}` })).toBe(appToken);
    expect(extractBearerJwt(`Bearer ${appToken}`)).toBeNull();
    expect(extractBearerJwt('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig')).toBe(
      'eyJhbGciOiJIUzI1NiJ9.payload.sig',
    );
    expect(
      extractPublishedAppApiToken({ authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig' }),
    ).toBeNull();
  });

  it('derives valid slugs and form fields from workflow input schema', () => {
    const slug = deriveDefaultSlug('企业 RAG 问答 Demo', 'f83ba3bd-d128-467d-a22e-75d7512f7d95');
    expect(slug).toMatch(/^[a-z0-9-]+$/);
    const fields = deriveInputFieldsFromSchema({
      type: 'object',
      required: ['question'],
      properties: {
        question: { type: 'string' },
        topK: { type: 'integer' },
        strict: { type: 'boolean' },
      },
    });
    expect(fields).toEqual([
      { name: 'question', label: 'question', type: 'string', required: true },
      { name: 'topK', label: 'topK', type: 'number', required: false },
      { name: 'strict', label: 'strict', type: 'boolean', required: false },
    ]);
  });

  it('enforces per-minute rate limits and resets on the next minute bucket', () => {
    const limiter = new InMemoryMinuteRateLimiter();
    const t0 = 60_000 * 100 + 5_000;
    expect(limiter.consume('k1', 2, t0).allowed).toBe(true);
    expect(limiter.consume('k1', 2, t0 + 100).allowed).toBe(true);
    const blocked = limiter.consume('k1', 2, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(limiter.consume('k1', 2, t0 + 60_000).allowed).toBe(true);
  });
});
