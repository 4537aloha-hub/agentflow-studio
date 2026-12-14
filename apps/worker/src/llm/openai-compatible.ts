import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { ProviderError } from './provider.js';
import type { LlmProvider, LlmResponse } from './provider.js';
import type { LlmToolCall } from '@agentflow/workflow-core';

const excluded = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  excluded.addSubnet(address, bits);

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function property(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9._:/-]{1,160}$/.test(value) ? value : null;
}

function tokens(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function decode(body: string, requestId: unknown): LlmResponse {
  const invalid = new ProviderError('LLM_INVALID_RESPONSE', true);
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw invalid;
  }
  const payload = object(json);
  const choices = payload?.choices;
  const choice = Array.isArray(choices) && choices.length === 1 ? object(choices[0]) : undefined;
  const message = object(choice?.message);
  const text = message?.content;
  if (
    text !== null &&
    text !== undefined &&
    (typeof text !== 'string' || Buffer.byteLength(text) > 64_000)
  )
    throw invalid;
  const rawCalls = message?.tool_calls;
  const toolCalls: LlmToolCall[] = [];
  if (rawCalls !== undefined && rawCalls !== null) {
    if (!Array.isArray(rawCalls) || rawCalls.length < 1 || rawCalls.length > 8) throw invalid;
    for (const value of rawCalls) {
      const call = object(value);
      const fn = object(call?.function);
      if (
        typeof call?.id !== 'string' ||
        !call.id.trim() ||
        call.id.length > 160 ||
        call.type !== 'function' ||
        typeof fn?.name !== 'string' ||
        !fn.name.trim() ||
        fn.name.length > 160 ||
        typeof fn.arguments !== 'string' ||
        Buffer.byteLength(fn.arguments) > 16_000
      )
        throw invalid;
      toolCalls.push({ toolCallId: call.id, toolName: fn.name, argumentsJson: fn.arguments });
    }
  }
  if ((!text || !text.trim()) && toolCalls.length === 0) throw invalid;
  const rawUsage = object(payload?.usage);
  const prompt = rawUsage?.prompt_tokens;
  const completion = rawUsage?.completion_tokens;
  const total = rawUsage?.total_tokens;
  if (payload?.usage != null && !(tokens(prompt) && tokens(completion) && tokens(total)))
    throw invalid;
  return {
    text: typeof text === 'string' ? text : '',
    ...(toolCalls.length ? { toolCalls } : {}),
    model: property(payload?.model),
    responseId: property(payload?.id),
    requestId: property(requestId),
    finishReason: property(choice?.finish_reason),
    usage:
      tokens(prompt) && tokens(completion) && tokens(total)
        ? { promptTokens: prompt, completionTokens: completion, totalTokens: total }
        : null,
  };
}

function httpError(status: number): ProviderError | undefined {
  if (status >= 200 && status < 300) return undefined;
  if (status === 401 || status === 403) return new ProviderError('LLM_AUTH_FAILED');
  if (status === 429) return new ProviderError('LLM_RATE_LIMITED');
  if (status === 404) return new ProviderError('LLM_MODEL_NOT_FOUND');
  if (status === 400 || status === 422) return new ProviderError('LLM_INVALID_PARAMETERS');
  return new ProviderError('LLM_REMOTE_ERROR', true);
}

export class OpenAICompatibleProvider implements LlmProvider {
  readonly kind = 'openai-compatible';
  readonly supportsToolCalls = true;
  private readonly endpoint: URL;
  private readonly localTest: boolean;

  constructor(
    private readonly settings: {
      baseUrl: string;
      allowedOrigins: readonly string[];
      apiKey: string;
      tokenParameter: 'max_tokens' | 'max_completion_tokens';
      temperature: boolean;
      allowLoopbackTest?: boolean;
    },
  ) {
    this.endpoint = new URL(settings.baseUrl);
    const url = this.endpoint;
    this.localTest =
      process.env.NODE_ENV === 'test' &&
      settings.allowLoopbackTest === true &&
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1';
    if (
      !settings.apiKey.trim() ||
      !settings.allowedOrigins.includes(url.origin) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (!this.localTest &&
        (url.protocol !== 'https:' ||
          url.port ||
          isIP(url.hostname) ||
          !url.hostname.includes('.')))
    ) {
      throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
    }
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  }

  async generate(input: Parameters<LlmProvider['generate']>[0]): Promise<LlmResponse> {
    const timer = AbortSignal.timeout(input.timeoutMs);
    const signal = AbortSignal.any([timer, input.signal]);
    const url = this.endpoint;
    let address: string;
    const start = performance.now();
    if (input.signal.aborted) throw new ProviderError('LLM_CANCELED_BEFORE_SEND');
    try {
      // Pin the address used by the request. A second DNS lookup could change its destination.
      address = this.localTest
        ? url.hostname
        : await Promise.race([
            lookup(url.hostname, { family: 4 }).then((entry) => entry.address),
            delay(input.timeoutMs, undefined, { signal, ref: false }).then(() => {
              throw new ProviderError('LLM_TIMEOUT');
            }),
          ]);
      if (!this.localTest && (isIP(address) !== 4 || excluded.check(address))) {
        throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
      }
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        input.signal.aborted
          ? 'LLM_CANCELED_BEFORE_SEND'
          : timer.aborted
            ? 'LLM_TIMEOUT'
            : 'LLM_NETWORK_ERROR',
      );
    }
    if (input.signal.aborted) throw new ProviderError('LLM_CANCELED_BEFORE_SEND');
    if (signal.aborted || performance.now() - start >= input.timeoutMs)
      throw new ProviderError('LLM_TIMEOUT');
    const messages = input.messages.map((message) => {
      if (message.role === 'assistant')
        return {
          role: 'assistant',
          content: message.content,
          ...(message.toolCalls
            ? {
                tool_calls: message.toolCalls.map((call) => ({
                  id: call.toolCallId,
                  type: 'function',
                  function: { name: call.toolName, arguments: call.argumentsJson },
                })),
              }
            : {}),
        };
      if (message.role === 'tool')
        return {
          role: 'tool',
          tool_call_id: message.toolCallId,
          name: message.name,
          content: message.content,
        };
      return { role: message.role, content: message.content };
    });
    const body = JSON.stringify({
      model: input.model,
      messages,
      stream: false,
      [this.settings.tokenParameter]: input.maxTokens,
      ...(this.settings.temperature ? { temperature: input.temperature } : {}),
      ...(input.tools?.length
        ? {
            tools: input.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
              },
            })),
            tool_choice: 'auto',
          }
        : {}),
    });
    const send = this.localTest ? httpRequest : httpsRequest;
    return new Promise<LlmResponse>((resolve, reject) => {
      const request = send(
        {
          hostname: address,
          port: url.port || undefined,
          servername: url.hostname,
          path: url.pathname,
          method: 'POST',
          agent: false,
          rejectUnauthorized: true,
          signal,
          headers: {
            host: url.host,
            authorization: `Bearer ${this.settings.apiKey}`,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            accept: 'application/json',
          },
        },
        (response) => {
          const error = httpError(response.statusCode ?? 0);
          if (error) {
            reject(error);
            response.destroy();
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 128_000) {
              reject(new ProviderError('LLM_INVALID_RESPONSE', true));
              response.destroy();
            } else chunks.push(chunk);
          });
          response.on('error', () =>
            reject(new ProviderError(timer.aborted ? 'LLM_TIMEOUT' : 'LLM_NETWORK_ERROR', true)),
          );
          response.on('end', () => {
            try {
              resolve(
                decode(Buffer.concat(chunks).toString('utf8'), response.headers['x-request-id']),
              );
            } catch (failure) {
              reject(failure);
            }
          });
        },
      );
      request.on('error', () =>
        reject(
          new ProviderError(
            timer.aborted
              ? 'LLM_TIMEOUT'
              : input.signal.aborted
                ? 'LLM_CALL_INDETERMINATE'
                : 'LLM_NETWORK_ERROR',
            true,
          ),
        ),
      );
      request.end(body);
    });
  }
}
