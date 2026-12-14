import { describe, expect, it } from 'vitest';
import {
  inferMcpToolRisk,
  normalizeMcpInputSchema,
  validateMcpEndpointUrl,
  validateMcpToolArguments,
} from '../src/modules/mcp/mcp.security.js';

describe('6D MCP security allowlist, risk inference, and argument schema validation', () => {
  it('enforces MCP_ALLOWED_ORIGINS when set and blocks loopback/private URLs otherwise', () => {
    expect(validateMcpEndpointUrl('https://mcp.vendor.com/rpc', {}).ok).toBe(true);
    expect(validateMcpEndpointUrl('http://127.0.0.1:3410/mcp', {}).ok).toBe(false);
    expect(validateMcpEndpointUrl('https://169.254.169.254/mcp', {}).ok).toBe(false);

    const withAllowlist = { MCP_ALLOWED_ORIGINS: 'http://127.0.0.1:3410,https://mcp.corp.test' };
    expect(validateMcpEndpointUrl('http://127.0.0.1:3410/mcp', withAllowlist)).toEqual({
      ok: true,
      normalizedUrl: 'http://127.0.0.1:3410/mcp',
    });
    const blocked = validateMcpEndpointUrl('https://unlisted.example.com/mcp', withAllowlist);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('MCP_ORIGIN_NOT_ALLOWED');
  });

  it('infers high risk and mandatory approval for destructive tools', () => {
    expect(
      inferMcpToolRisk('ticket_refund', 'Process customer refund', { destructiveHint: true }),
    ).toEqual({
      riskLevel: 'high',
      requireApproval: true,
    });
    expect(
      inferMcpToolRisk('workspace_clock', 'Read current time', { readOnlyHint: true }),
    ).toEqual({
      riskLevel: 'low',
      requireApproval: false,
    });
  });

  it('validates arguments against normalized JSON schema', () => {
    const schema = normalizeMcpInputSchema({
      type: 'object',
      required: ['orderId', 'amount'],
      properties: {
        orderId: { type: 'string' },
        amount: { type: 'number' },
      },
      additionalProperties: false,
    });

    expect(validateMcpToolArguments({ orderId: 'ORD-1001', amount: 99 }, schema).ok).toBe(true);
    expect(validateMcpToolArguments({ orderId: 'ORD-1001' }, schema).ok).toBe(false);
    expect(validateMcpToolArguments({ orderId: 'ORD-1001', amount: '99' }, schema).ok).toBe(false);
    expect(
      validateMcpToolArguments({ orderId: 'ORD-1001', amount: 99, extra: true }, schema).ok,
    ).toBe(false);
  });
});
