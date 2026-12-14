import { describe, expect, it, vi } from 'vitest';
import { containsRunCredentials, redactRunData } from '@agentflow/shared-types';
import type { HttpNodeRequest, HttpNodeResponse } from '@agentflow/workflow-core';
import {
  SafeHttpClient,
  SafeHttpError,
  loadSafeHttpSettings,
} from '../src/http/safe-http-client.js';
import type {
  ResolvedAddress,
  SafeDnsResolver,
  SafeHttpTransport,
} from '../src/http/safe-http-client.js';

const publicAddress = { address: '93.184.216.34', family: 4 } as const satisfies ResolvedAddress;
const goodResponse: HttpNodeResponse = {
  statusCode: 200,
  headers: { 'content-type': 'application/json' },
  body: { data: 'ok' },
  text: '{"data":"ok"}',
  durationMs: 3,
};

function request(overrides: Partial<HttpNodeRequest> = {}): HttpNodeRequest {
  return {
    method: 'GET',
    url: 'https://api.example.test/v1/items',
    queryParams: [],
    headers: [],
    bodyType: 'none',
    contentType: 'application/json',
    timeoutMs: 5_000,
    maxResponseBytes: 32_000,
    responseBodyPath: '',
    failOnNon2xx: true,
    maxAttempts: 1,
    ...overrides,
  };
}

function setup(
  resolve: SafeDnsResolver = async () => [publicAddress],
  send: SafeHttpTransport['send'] = async () => goodResponse,
  env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    HTTP_ALLOWED_ORIGINS: 'https://api.example.test',
  },
) {
  const transport: SafeHttpTransport = { send: vi.fn(send) };
  return { client: new SafeHttpClient(loadSafeHttpSettings(env), resolve, transport), transport };
}

describe('SafeHttpClient allowlist and DNS pinning', () => {
  it('fails closed when no origins are configured', async () => {
    const { client } = setup(
      async () => [publicAddress],
      async () => goodResponse,
      {
        NODE_ENV: 'production',
      },
    );
    await expect(client.send(request(), new AbortController().signal)).rejects.toMatchObject({
      code: 'HTTP_URL_NOT_ALLOWED',
    });
  });

  it('accepts only the exact canonical HTTPS origin and pins a validated DNS address', async () => {
    const resolver = vi.fn(async () => [publicAddress]);
    const send = vi.fn(async () => goodResponse);
    const { client, transport } = setup(resolver, send);
    await expect(client.send(request(), new AbortController().signal)).resolves.toEqual(
      goodResponse,
    );
    expect(resolver).toHaveBeenCalledWith('api.example.test');
    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'https://api.example.test' }),
      expect.any(Object),
      publicAddress,
      5_000,
      expect.any(AbortSignal),
    );
  });

  it('rejects lookalike origins, alternate ports, paths, and user information', async () => {
    const { client } = setup();
    for (const url of [
      'https://api.example.test.attacker.invalid/',
      'https://api.example.test:8443/',
      'https://user:pass@api.example.test/',
      'http://api.example.test/',
      'file:///etc/passwd',
      'gopher://api.example.test/',
    ]) {
      await expect(
        client.send(request({ url }), new AbortController().signal),
      ).rejects.toMatchObject({
        code: 'HTTP_URL_NOT_ALLOWED',
      });
    }
  });

  it('rejects localhost, local and single-label origins at settings load', () => {
    for (const origin of ['https://localhost', 'https://service.local', 'https://metadata']) {
      expect(() =>
        loadSafeHttpSettings({ NODE_ENV: 'production', HTTP_ALLOWED_ORIGINS: origin }),
      ).toThrow();
    }
  });

  it('rejects production HTTP origins but permits an explicitly allowlisted development origin', async () => {
    expect(() =>
      loadSafeHttpSettings({
        NODE_ENV: 'production',
        HTTP_ALLOWED_ORIGINS: 'http://api.example.test',
      }),
    ).toThrow();
    const dev = setup(
      async () => [publicAddress],
      async () => goodResponse,
      {
        NODE_ENV: 'development',
        HTTP_ALLOWED_ORIGINS: 'http://api.example.test',
      },
    );
    await expect(
      dev.client.send(
        request({ url: 'http://api.example.test/resource' }),
        new AbortController().signal,
      ),
    ).resolves.toEqual(goodResponse);
  });

  it.each([
    ['localhost', '127.0.0.1', 4],
    ['loopback IPv4', '127.99.2.1', 4],
    ['RFC1918 IPv4', '10.2.3.4', 4],
    ['link-local metadata', '169.254.169.254', 4],
    ['carrier-grade NAT', '100.64.1.1', 4],
    ['IPv6 loopback', '::1', 6],
    ['IPv6 ULA', 'fd00::1', 6],
    ['IPv6 link-local', 'fe80::1', 6],
    ['IPv4-mapped IPv6', '::ffff:127.0.0.1', 6],
  ])('rejects non-public DNS result: %s', async (_name, address, family) => {
    const send = vi.fn(async () => goodResponse);
    const { client, transport } = setup(async () => [{ address, family } as ResolvedAddress], send);
    await expect(client.send(request(), new AbortController().signal)).rejects.toMatchObject({
      code: 'HTTP_SSRF_BLOCKED',
    });
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('rejects a DNS answer set containing both public and private records', async () => {
    const { client, transport } = setup(async () => [
      publicAddress,
      { address: '192.168.1.4', family: 4 },
    ]);
    await expect(client.send(request(), new AbortController().signal)).rejects.toMatchObject({
      code: 'HTTP_SSRF_BLOCKED',
    });
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('rejects empty, invalid, and failing DNS results', async () => {
    for (const resolve of [
      async () => [],
      async () => [{ address: 'not-an-ip', family: 4 } as ResolvedAddress],
      async () => {
        throw new Error('dns detail must not escape');
      },
    ]) {
      const { client } = setup(resolve);
      await expect(client.send(request(), new AbortController().signal)).rejects.toMatchObject({
        code: 'HTTP_DNS_VALIDATION_FAILED',
      });
    }
  });

  it('rejects IP-literal targets even if an operator accidentally adds them', async () => {
    expect(() =>
      loadSafeHttpSettings({
        NODE_ENV: 'production',
        HTTP_ALLOWED_ORIGINS: 'https://93.184.216.34',
      }),
    ).toThrow();
    const { client } = setup();
    await expect(
      client.send(request({ url: 'https://93.184.216.34/' }), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'HTTP_URL_NOT_ALLOWED' });
  });
});

describe('SafeHttpClient request safety', () => {
  it('appends query values after allowlist validation without changing the origin', async () => {
    const { client, transport } = setup();
    await client.send(
      request({ queryParams: [{ key: 'q', value: 'two words' }] }),
      new AbortController().signal,
    );
    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({ search: '?q=two+words', origin: 'https://api.example.test' }),
      expect.any(Object),
      expect.any(Object),
      expect.any(Number),
      expect.any(AbortSignal),
    );
  });

  it('rejects query keys likely to carry credentials and malformed keys', async () => {
    const { client, transport } = setup();
    for (const key of ['access_token', 'api-key', 'x-auth', 'clientSecret', 'secret', 'bad\nkey']) {
      await expect(
        client.send(request({ queryParams: [{ key, value: 'x' }] }), new AbortController().signal),
      ).rejects.toMatchObject({ code: 'HTTP_INVALID_CONFIG' });
    }
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('rejects credential-like query keys already present in an interpolated URL', async () => {
    const { client, transport } = setup();
    await expect(
      client.send(
        request({ url: 'https://api.example.test/items?session_token=private' }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'HTTP_INVALID_CONFIG' });
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('rejects proxy, hop-by-hop, content and credential headers', async () => {
    const { client } = setup();
    for (const key of [
      'Host',
      'Authorization',
      'X-Api-Key',
      'X-Auth-Token',
      'X-Session-Id',
      'Proxy-Authorization',
      'Content-Type',
      'Connection',
    ]) {
      await expect(
        client.send(request({ headers: [{ key, value: 'secret' }] }), new AbortController().signal),
      ).rejects.toMatchObject({ code: 'HTTP_INVALID_CONFIG' });
    }
  });

  it('redacts credential-like response keys before run results are persisted', () => {
    expect(
      redactRunData({
        access_key: 'private',
        sessionToken: 'private',
        x_api_key: 'private',
        result: 'visible',
      }),
    ).toEqual({
      access_key: '[redacted]',
      sessionToken: '[redacted]',
      x_api_key: '[redacted]',
      result: 'visible',
    });
    expect(containsRunCredentials({ key: 'source', value: 'workflow' })).toBe(false);
    expect(containsRunCredentials({ apiKey: 'private' })).toBe(true);
    expect(redactRunData({ key: 'source', value: 'workflow' })).toEqual({
      key: 'source',
      value: 'workflow',
    });
  });

  it('enforces server-side body, response and timeout limits', async () => {
    const { client, transport } = setup(
      async () => [publicAddress],
      async () => goodResponse,
      {
        NODE_ENV: 'production',
        HTTP_ALLOWED_ORIGINS: 'https://api.example.test',
        HTTP_MAX_BODY_BYTES: '1024',
        HTTP_MAX_RESPONSE_BYTES: '1024',
        HTTP_REQUEST_TIMEOUT_MS: '1000',
      },
    );
    await expect(
      client.send(
        request({ bodyType: 'text', body: 'x'.repeat(1025), maxResponseBytes: 1024 }),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'HTTP_INVALID_CONFIG' });
    expect(transport.send).not.toHaveBeenCalled();
    await expect(
      client.send(
        request({ maxResponseBytes: 1025, timeoutMs: 1500 }),
        new AbortController().signal,
      ),
    ).resolves.toEqual(goodResponse);
    expect(transport.send).toHaveBeenLastCalledWith(
      expect.any(URL),
      expect.objectContaining({ maxResponseBytes: 1024 }),
      publicAddress,
      1000,
      expect.any(AbortSignal),
    );
  });

  it('rejects transport redirects even when an injected transport returns one', async () => {
    const { client } = setup(
      async () => [publicAddress],
      async () => ({ ...goodResponse, statusCode: 302 }),
    );
    await expect(client.send(request(), new AbortController().signal)).rejects.toMatchObject({
      code: 'HTTP_REDIRECT_BLOCKED',
    });
  });

  it('retries only bounded GET failures known to happen before send', async () => {
    const send = vi
      .fn<SafeHttpTransport['send']>()
      .mockRejectedValueOnce(new SafeHttpError('HTTP_NETWORK_ERROR', false))
      .mockResolvedValueOnce(goodResponse);
    const { client } = setup(async () => [publicAddress], send);
    await client.send(request({ maxAttempts: 2 }), new AbortController().signal);
    expect(send).toHaveBeenCalledTimes(2);

    const postSend = vi
      .fn<SafeHttpTransport['send']>()
      .mockRejectedValue(new SafeHttpError('HTTP_CALL_INDETERMINATE', true));
    const post = setup(async () => [publicAddress], postSend);
    await expect(
      post.client.send(request({ method: 'POST', maxAttempts: 3 }), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'HTTP_CALL_INDETERMINATE' });
    expect(postSend).toHaveBeenCalledTimes(1);
  });

  it('does not retry a result with uncertain external side effects', async () => {
    const send = vi
      .fn<SafeHttpTransport['send']>()
      .mockRejectedValue(new SafeHttpError('HTTP_TIMEOUT', true));
    const { client } = setup(async () => [publicAddress], send);
    await expect(
      client.send(request({ maxAttempts: 3 }), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'HTTP_TIMEOUT', uncertain: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('honors an already aborted workflow signal before DNS or network access', async () => {
    const resolve = vi.fn(async () => [publicAddress]);
    const send = vi.fn(async () => goodResponse);
    const { client, transport } = setup(resolve, send);
    const abort = new AbortController();
    abort.abort();
    await expect(client.send(request(), abort.signal)).rejects.toMatchObject({
      code: 'HTTP_NETWORK_ERROR',
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(transport.send).not.toHaveBeenCalled();
  });
});
