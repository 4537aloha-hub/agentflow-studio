import { describe, expect, it } from 'vitest';
import { readApiEnvironment } from '../src/config/environment.js';

describe('readApiEnvironment', () => {
  it('requires a strong JWT signing secret and a valid browser origin', () => {
    expect(() =>
      readApiEnvironment({
        NODE_ENV: 'test',
        PORT: '3000',
        AUTH_JWT_SECRET: 'short',
        WEB_ORIGIN: 'http://127.0.0.1:5173',
      }),
    ).toThrow('AUTH_JWT_SECRET must contain at least 32 bytes.');

    expect(() =>
      readApiEnvironment({
        NODE_ENV: 'test',
        PORT: '3000',
        AUTH_JWT_SECRET: 'a'.repeat(32),
        WEB_ORIGIN: 'https://example.test/path',
      }),
    ).toThrow('WEB_ORIGIN must be a single http(s) origin without a path.');
  });

  it('requires the production web origin and marks production cookies Secure', () => {
    expect(() =>
      readApiEnvironment({ NODE_ENV: 'production', AUTH_JWT_SECRET: 'a'.repeat(32) }),
    ).toThrow('WEB_ORIGIN must be a single http(s) origin without a path.');

    expect(
      readApiEnvironment({
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'a'.repeat(32),
        WEB_ORIGIN: 'https://studio.example.test',
        FILE_STORAGE_DIR: 'D:\\AgentFlow\\persistent-files',
      }).secureCookies,
    ).toBe(true);
  });
});
