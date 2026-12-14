import { describe, expect, it } from 'vitest';
import {
  decryptModelApiKey,
  encryptModelApiKey,
  maskModelApiKey,
  validateModelBaseUrl,
} from '../src/modules/model-profiles/model-profiles.crypto.js';

describe('ModelProfile AES-256-GCM encryption, masking, and SSRF URL validation', () => {
  it('encrypts with random IVs, decrypts cleanly, and fails with wrong secret', () => {
    const secret = 'test-server-secret-seed-at-least-32-bytes';
    const plain = 'sk-test-live-1234567890abcdef';
    const c1 = encryptModelApiKey(plain, secret);
    const c2 = encryptModelApiKey(plain, secret);

    expect(c1).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain(plain);
    expect(decryptModelApiKey(c1, secret)).toBe(plain);
    expect(() => decryptModelApiKey(c1, 'different-secret-seed-at-least-32-bytes')).toThrow();
  });

  it('masks API keys without exposing middle secret characters', () => {
    expect(maskModelApiKey('sk-proj-abcdef123456')).toBe('sk-••••3456');
    expect(maskModelApiKey('short')).toBe('••••••••');
  });

  it('blocks non-HTTPS, localhost, and private/metadata IPs while accepting public HTTPS URLs', () => {
    expect(validateModelBaseUrl('https://api.openai.com/v1/')).toEqual({
      ok: true,
      normalizedUrl: 'https://api.openai.com/v1',
    });
    expect(validateModelBaseUrl('http://api.openai.com/v1').ok).toBe(false);
    expect(validateModelBaseUrl('https://127.0.0.1:8080/v1').ok).toBe(false);
    expect(validateModelBaseUrl('https://localhost/v1').ok).toBe(false);
    expect(validateModelBaseUrl('https://169.254.169.254/latest').ok).toBe(false);
    expect(validateModelBaseUrl('https://10.0.0.5/v1').ok).toBe(false);
    expect(validateModelBaseUrl('https://user:pass@api.openai.com/v1').ok).toBe(false);
  });
});
