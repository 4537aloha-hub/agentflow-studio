import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  RequestOptions as HttpRequestOptions,
} from 'node:http';
import type { JsonValue } from '@agentflow/shared-types';
import { isSensitiveCredentialName } from '@agentflow/shared-types';
import type { HttpNodeRequest, HttpNodeResponse } from '@agentflow/workflow-core';
import ipaddr from 'ipaddr.js';

export type HttpExecutionCode =
  | 'HTTP_URL_NOT_ALLOWED'
  | 'HTTP_SSRF_BLOCKED'
  | 'HTTP_DNS_VALIDATION_FAILED'
  | 'HTTP_REDIRECT_BLOCKED'
  | 'HTTP_TIMEOUT'
  | 'HTTP_RESPONSE_TOO_LARGE'
  | 'HTTP_INVALID_RESPONSE'
  | 'HTTP_NETWORK_ERROR'
  | 'HTTP_CALL_INDETERMINATE'
  | 'HTTP_REQUEST_MISMATCH'
  | 'HTTP_PROVIDER_NOT_CONFIGURED'
  | 'HTTP_INVALID_CONFIG'
  | 'HTTP_NON_SUCCESS_STATUS';

export class SafeHttpError extends Error {
  constructor(
    readonly code: HttpExecutionCode,
    readonly uncertain = false,
  ) {
    super(code);
    this.name = 'SafeHttpError';
  }
}

export interface SafeHttpSettings {
  readonly allowedOrigins: ReadonlySet<string>;
  readonly allowHttp: boolean;
  readonly maxTimeoutMs: number;
  readonly maxResponseBytes: number;
  readonly maxBodyBytes: number;
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

export type SafeDnsResolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export interface SafeHttpTransport {
  send(
    url: URL,
    request: HttpNodeRequest,
    address: ResolvedAddress,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<HttpNodeResponse>;
}

const forbiddenControlHeader =
  /^(host|set-cookie|proxy-authorization|proxy-connection|connection|keep-alive|transfer-encoding|content-length|content-type|accept-encoding|te|trailer|upgrade|forwarded|x-forwarded-.+)$/i;
const responseHeaderAllowlist = new Set([
  'content-type',
  'etag',
  'last-modified',
  'cache-control',
  'retry-after',
]);
const headerNamePattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const urlMaxLength = 2_048;

function boundedInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer from ${min} through ${max}.`);
  }
  return value;
}

function canonicalOrigin(raw: string, allowHttp: boolean): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('HTTP_ALLOWED_ORIGINS contains an invalid origin.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const localHost =
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    !hostname.includes('.');
  if (
    (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) ||
    !hostname ||
    hostname.endsWith('.') ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    /[*{}]/.test(raw) ||
    ipaddr.isValid(hostname) ||
    localHost
  ) {
    throw new Error(
      'HTTP_ALLOWED_ORIGINS entries must be exact approved DNS origins without paths.',
    );
  }
  return url.origin;
}

export function loadSafeHttpSettings(env: NodeJS.ProcessEnv = process.env): SafeHttpSettings {
  const allowHttp = env.NODE_ENV !== 'production';
  const origins = (env.HTTP_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return Object.freeze({
    allowedOrigins: new Set(origins.map((origin) => canonicalOrigin(origin, allowHttp))),
    allowHttp,
    maxTimeoutMs: boundedInteger(env, 'HTTP_REQUEST_TIMEOUT_MS', 15_000, 100, 60_000),
    maxResponseBytes: boundedInteger(env, 'HTTP_MAX_RESPONSE_BYTES', 100_000, 1_024, 100_000),
    maxBodyBytes: boundedInteger(env, 'HTTP_MAX_BODY_BYTES', 64_000, 1_024, 256_000),
  });
}

export const resolveSafeDns: SafeDnsResolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map(({ address, family }) => ({ address, family: family as 4 | 6 }));
};

function assertPublicAddress(address: ResolvedAddress): void {
  try {
    const parsed = ipaddr.parse(address.address);
    if ((parsed.kind() === 'ipv4' ? 4 : 6) !== address.family || parsed.range() !== 'unicast') {
      throw new SafeHttpError('HTTP_SSRF_BLOCKED');
    }
  } catch (error) {
    if (error instanceof SafeHttpError) throw error;
    throw new SafeHttpError('HTTP_DNS_VALIDATION_FAILED');
  }
}

function assertRequestHeaders(entries: HttpNodeRequest['headers']): Record<string, string> {
  const headers: Record<string, string> = { 'accept-encoding': 'identity' };
  for (const { key, value } of entries) {
    const name = key.trim();
    if (
      !headerNamePattern.test(name) ||
      forbiddenControlHeader.test(name) ||
      isSensitiveCredentialName(name) ||
      /[\r\n\0]/.test(value)
    ) {
      throw new SafeHttpError('HTTP_INVALID_CONFIG');
    }
    const normalized = name.toLowerCase();
    if (Object.hasOwn(headers, normalized)) throw new SafeHttpError('HTTP_INVALID_CONFIG');
    headers[normalized] = value;
  }
  return headers;
}

function filteredResponseHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of responseHeaderAllowlist) {
    const value = headers[name];
    if (typeof value === 'string') result[name] = value.slice(0, 2_048);
  }
  return result;
}

async function nodeTransport(
  url: URL,
  request: HttpNodeRequest,
  address: ResolvedAddress,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<HttpNodeResponse> {
  const headers = assertRequestHeaders(request.headers);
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
  const requestOptions: HttpRequestOptions = {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port || (url.protocol === 'https:' ? 443 : 80),
    path: `${url.pathname}${url.search}`,
    method: request.method,
    headers,
    agent: false,
    lookup: (_hostname, options, callback) => {
      if (typeof options === 'object' && options.all) {
        callback(null, [{ address: address.address, family: address.family }]);
      } else {
        callback(null, address.address, address.family);
      }
    },
  };

  return new Promise((resolve, reject) => {
    let requestMayHaveBeenSent = false;
    let settled = false;
    const abortRequest = () => {
      client.destroy();
      finish(
        new SafeHttpError(
          requestMayHaveBeenSent ? 'HTTP_CALL_INDETERMINATE' : 'HTTP_NETWORK_ERROR',
          requestMayHaveBeenSent,
        ),
      );
    };
    const finish = (error?: SafeHttpError, result?: HttpNodeResponse) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abortRequest);
      clearTimeout(timer);
      if (error) reject(error);
      else if (result) resolve(result);
      else reject(new SafeHttpError('HTTP_NETWORK_ERROR', requestMayHaveBeenSent));
    };
    const onResponse = (response: IncomingMessage) => {
      if (
        response.statusCode !== undefined &&
        response.statusCode >= 300 &&
        response.statusCode < 400
      ) {
        response.destroy();
        finish(new SafeHttpError('HTTP_REDIRECT_BLOCKED'));
        return;
      }
      const encoding = String(response.headers['content-encoding'] ?? 'identity').toLowerCase();
      if (encoding !== 'identity') {
        response.destroy();
        finish(new SafeHttpError('HTTP_INVALID_RESPONSE'));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.byteLength;
        if (size > request.maxResponseBytes) {
          response.destroy();
          client.destroy();
          finish(new SafeHttpError('HTTP_RESPONSE_TOO_LARGE'));
          return;
        }
        chunks.push(buffer);
      });
      response.once('aborted', () => finish(new SafeHttpError('HTTP_NETWORK_ERROR', true)));
      response.once('error', () => finish(new SafeHttpError('HTTP_NETWORK_ERROR', true)));
      response.once('end', () => {
        if (settled) return;
        const raw = Buffer.concat(chunks).toString('utf8');
        const contentType = String(response.headers['content-type'] ?? '').toLowerCase();
        let parsed: JsonValue;
        if (contentType.includes('application/json') || contentType.includes('+json')) {
          try {
            parsed = raw ? (JSON.parse(raw) as JsonValue) : null;
          } catch {
            finish(new SafeHttpError('HTTP_INVALID_RESPONSE'));
            return;
          }
        } else parsed = raw;
        finish(undefined, {
          statusCode: response.statusCode ?? 0,
          headers: filteredResponseHeaders(response.headers),
          body: parsed,
          text: raw,
          durationMs: Math.max(0, Date.now() - startedAt),
        });
      });
    };
    const client =
      url.protocol === 'https:'
        ? httpsRequest(
            url,
            { ...requestOptions, rejectUnauthorized: true, servername: url.hostname },
            onResponse,
          )
        : httpRequest(url, requestOptions, onResponse);
    client.on('socket', (socket) => {
      socket.once(url.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
        requestMayHaveBeenSent = true;
      });
    });
    client.once('error', (error: NodeJS.ErrnoException) => {
      finish(
        new SafeHttpError(
          error.code === 'ETIMEDOUT' ? 'HTTP_TIMEOUT' : 'HTTP_NETWORK_ERROR',
          requestMayHaveBeenSent,
        ),
      );
    });
    const timer = setTimeout(() => {
      client.destroy();
      finish(new SafeHttpError('HTTP_TIMEOUT', requestMayHaveBeenSent));
    }, timeoutMs);
    timer.unref?.();
    if (signal.aborted) {
      abortRequest();
      return;
    }
    signal.addEventListener('abort', abortRequest, { once: true });
    if (body !== undefined) client.end(body);
    else client.end();
  });
}

export class SafeHttpClient {
  constructor(
    private readonly settings: SafeHttpSettings,
    private readonly resolver: SafeDnsResolver = resolveSafeDns,
    private readonly transport: SafeHttpTransport = { send: nodeTransport },
  ) {}

  async send(request: HttpNodeRequest, workflowSignal: AbortSignal): Promise<HttpNodeResponse> {
    if (workflowSignal.aborted) throw new SafeHttpError('HTTP_NETWORK_ERROR');
    assertRequestHeaders(request.headers);
    if (!this.settings.allowedOrigins.size) throw new SafeHttpError('HTTP_URL_NOT_ALLOWED');
    if (!request.url || request.url.length > urlMaxLength)
      throw new SafeHttpError('HTTP_URL_NOT_ALLOWED');

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      throw new SafeHttpError('HTTP_URL_NOT_ALLOWED');
    }
    if (
      (url.protocol !== 'https:' && !(this.settings.allowHttp && url.protocol === 'http:')) ||
      url.username ||
      url.password ||
      url.hash ||
      url.hostname.endsWith('.') ||
      !this.settings.allowedOrigins.has(url.origin)
    ) {
      throw new SafeHttpError('HTTP_URL_NOT_ALLOWED');
    }

    const safeUrl = new URL(url);
    for (const { key, value } of request.queryParams) {
      if (!key.trim() || /[\r\n\0]/.test(key) || isSensitiveCredentialName(key))
        throw new SafeHttpError('HTTP_INVALID_CONFIG');
      safeUrl.searchParams.append(key, value);
    }
    if ([...safeUrl.searchParams.keys()].some(isSensitiveCredentialName))
      throw new SafeHttpError('HTTP_INVALID_CONFIG');
    if (safeUrl.href.length > urlMaxLength) throw new SafeHttpError('HTTP_URL_NOT_ALLOWED');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (ipaddr.isValid(hostname)) throw new SafeHttpError('HTTP_SSRF_BLOCKED');

    let addresses: readonly ResolvedAddress[];
    try {
      addresses = await this.resolver(hostname);
    } catch {
      throw new SafeHttpError('HTTP_DNS_VALIDATION_FAILED');
    }
    if (!addresses.length) throw new SafeHttpError('HTTP_DNS_VALIDATION_FAILED');
    for (const address of addresses) assertPublicAddress(address);

    const body =
      request.bodyType === 'none'
        ? ''
        : request.bodyType === 'json'
          ? JSON.stringify(request.body ?? null)
          : typeof request.body === 'string'
            ? request.body
            : JSON.stringify(request.body);
    if (Buffer.byteLength(body) > this.settings.maxBodyBytes)
      throw new SafeHttpError('HTTP_INVALID_CONFIG');
    const timeoutMs = Math.min(request.timeoutMs, this.settings.maxTimeoutMs);
    const maxBytes = Math.min(request.maxResponseBytes, this.settings.maxResponseBytes);
    if (timeoutMs < 100 || maxBytes < 1_024) throw new SafeHttpError('HTTP_INVALID_CONFIG');
    const boundedRequest = { ...request, maxResponseBytes: maxBytes };
    const pinnedAddress = addresses[0]!;
    const attempts = request.method === 'GET' ? Math.min(3, Math.max(1, request.maxAttempts)) : 1;
    let lastError: SafeHttpError | undefined;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (workflowSignal.aborted) throw new SafeHttpError('HTTP_NETWORK_ERROR');
      try {
        const response = await this.transport.send(
          safeUrl,
          boundedRequest,
          pinnedAddress,
          timeoutMs,
          workflowSignal,
        );
        if (response.statusCode >= 300 && response.statusCode < 400)
          throw new SafeHttpError('HTTP_REDIRECT_BLOCKED');
        return response;
      } catch (error) {
        lastError =
          error instanceof SafeHttpError ? error : new SafeHttpError('HTTP_NETWORK_ERROR', true);
        if (
          attempt === attempts ||
          lastError.uncertain ||
          !['HTTP_NETWORK_ERROR', 'HTTP_TIMEOUT'].includes(lastError.code)
        )
          throw lastError;
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(100 * 2 ** (attempt - 1), 500)),
        );
      }
    }
    throw lastError ?? new SafeHttpError('HTTP_NETWORK_ERROR');
  }
}
