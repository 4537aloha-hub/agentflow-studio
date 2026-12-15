import { describe, expect, it } from 'vitest';
import { sanitizeLogMessage } from '../src/common/log-sanitizer.js';

describe('sanitizeLogMessage', () => {
  it('strips CRLF, ANSI escapes and control characters to block log forging', () => {
    const esc = String.fromCharCode(0x1b);
    const nul = String.fromCharCode(0x00);
    const input = `normal error\r\n{"event":"forged","admin":true}${esc}[31mRED${esc}[0m${nul}tail`;
    const sanitized = sanitizeLogMessage(input);
    expect(sanitized.includes('\r')).toBe(false);
    expect(sanitized.includes('\n')).toBe(false);
    expect(sanitized.includes(nul)).toBe(false);
    expect(sanitized.includes(esc)).toBe(false);
    expect(sanitized).toContain('normal error');
    expect(sanitized).toContain('RED');
  });

  it('redacts database/redis URL passwords, Bearer tokens, sk- and af_app_ secrets', () => {
    const input =
      'Failed connecting postgresql://agentflow:supersecret123@127.0.0.1:5432/db and redis://:redispw999@127.0.0.1:6379/0 with Bearer eyJhbGciOi.payload.sig sk-liveSecretKey99999 af_app_plainToken12345';
    const sanitized = sanitizeLogMessage(input);
    expect(sanitized).not.toContain('supersecret123');
    expect(sanitized).not.toContain('redispw999');
    expect(sanitized).not.toContain('eyJhbGciOi.payload.sig');
    expect(sanitized).not.toContain('liveSecretKey99999');
    expect(sanitized).not.toContain('plainToken12345');
    expect(sanitized).toContain('postgresql://agentflow:[REDACTED]@127.0.0.1:5432/db');
    expect(sanitized).toContain('redis://:[REDACTED]@127.0.0.1:6379/0');
    expect(sanitized).toContain('Bearer [REDACTED]');
  });

  it('truncates excessively long messages safely', () => {
    const sanitized = sanitizeLogMessage('a'.repeat(1000), 64);
    expect(sanitized.length).toBeLessThanOrEqual(80);
    expect(sanitized.endsWith('...[truncated]')).toBe(true);
  });
});
