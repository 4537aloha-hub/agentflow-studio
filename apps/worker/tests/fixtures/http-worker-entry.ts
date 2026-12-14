import { runWorker } from '../../src/runtime.js';
import { openBroker } from '../../src/broker.js';
import { SafeHttpClient, loadSafeHttpSettings } from '../../src/http/safe-http-client.js';
import type { HttpNodeRequest, HttpNodeResponse } from '@agentflow/workflow-core';
import type { ResolvedAddress, SafeHttpTransport } from '../../src/http/safe-http-client.js';

const fixtureOrigin = process.env.HTTP_TEST_TRANSPORT_ORIGIN;
if (!fixtureOrigin) throw new Error('Integration test transport origin is required.');
const fixtureUrl = new URL(fixtureOrigin);
if (fixtureUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(fixtureUrl.hostname)) {
  throw new Error('Integration test transport must target a local fixture server.');
}

const transport: SafeHttpTransport = {
  async send(
    target: URL,
    request: HttpNodeRequest,
    _address: ResolvedAddress,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<HttpNodeResponse> {
    const headers: Record<string, string> = Object.fromEntries(
      request.headers.map(({ key, value }) => [key.toLowerCase(), value]),
    );
    if (request.bodyType !== 'none') headers['content-type'] = request.contentType;
    const body =
      request.bodyType === 'none'
        ? undefined
        : request.bodyType === 'json'
          ? JSON.stringify(request.body ?? null)
          : typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body);
    const startedAt = Date.now();
    const localUrl = new URL(`${target.pathname}${target.search}`, fixtureUrl);
    const response = await fetch(localUrl, {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    const raw = await response.text();
    if (Buffer.byteLength(raw) > request.maxResponseBytes)
      throw new Error('HTTP test fixture response exceeded configured maximum.');
    const type = response.headers.get('content-type')?.toLowerCase() ?? '';
    const parsed = type.includes('application/json')
      ? (JSON.parse(raw) as HttpNodeResponse['body'])
      : raw;
    const safeHeaders: Record<string, string> = {};
    for (const key of ['content-type', 'etag', 'last-modified', 'cache-control', 'retry-after']) {
      const value = response.headers.get(key);
      if (value) safeHeaders[key] = value.slice(0, 2_048);
    }
    return {
      statusCode: response.status,
      headers: safeHeaders,
      body: parsed,
      text: raw,
      durationMs: Date.now() - startedAt,
    };
  },
};

const client = new SafeHttpClient(
  loadSafeHttpSettings(),
  async () => [{ address: '93.184.216.34', family: 4 }],
  transport,
);
const shutdown = new AbortController();
process.once('SIGINT', () => shutdown.abort('SIGINT'));
process.once('SIGTERM', () => shutdown.abort('SIGTERM'));

void runWorker(
  shutdown.signal,
  'agentflow-http-integration-worker',
  () => undefined,
  () => openBroker({ httpClient: client }),
).catch(() => {
  process.exitCode = 1;
});
