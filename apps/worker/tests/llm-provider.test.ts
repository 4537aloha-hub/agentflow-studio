import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenAICompatibleProvider } from '../src/llm/openai-compatible.js';
import { loadLlmProfile, validateProfile } from '../src/llm/config.js';
import { MockLlmProvider, ProviderError } from '../src/llm/provider.js';

const servers: ReturnType<typeof createServer>[] = [];
const exampleKey = 'fixture-credential-value';
const input = {
  modelProfileId: 'default',
  model: 'fixture-model',
  messages: [
    { role: 'system' as const, content: 'Summarize' },
    { role: 'user' as const, content: 'Alice' },
  ],
  temperature: 0.4,
  maxTokens: 12,
  timeoutMs: 1_500,
  signal: new AbortController().signal,
};
const success = {
  id: 'chat-fixture',
  model: 'fixture-model',
  choices: [{ message: { content: 'done' }, finish_reason: 'stop' }],
};

async function fixture(
  reply: (res: ServerResponse, body: unknown) => void,
  options: { temperature?: boolean; legacy?: boolean } = {},
) {
  const seen: unknown[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    seen.push({
      body,
      url: req.url,
      authenticated: req.headers.authorization === `Bearer ${exampleKey}`,
    });
    reply(res, body);
  });
  servers.push(server);
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await ready;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address.');
  const origin = `http://127.0.0.1:${address.port}`;
  const provider = new OpenAICompatibleProvider({
    baseUrl: `${origin}/v1`,
    apiKey: exampleKey,
    allowedOrigins: [origin],
    allowLoopbackTest: true,
    temperature: options.temperature ?? true,
    tokenParameter: options.legacy ? 'max_tokens' : 'max_completion_tokens',
  });
  return { provider, seen };
}
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe('Chat Completions over controlled HTTP', () => {
  it('sends roles, temperature and token limit, and returns actual usage and identifiers', async () => {
    const { provider, seen } = await fixture((res) => {
      res.setHeader('x-request-id', 'req-fixture');
      res.end(
        JSON.stringify({
          ...success,
          usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
        }),
      );
    });
    expect(await provider.generate(input)).toEqual({
      text: 'done',
      model: 'fixture-model',
      responseId: 'chat-fixture',
      requestId: 'req-fixture',
      finishReason: 'stop',
      usage: { promptTokens: 8, completionTokens: 4, totalTokens: 12 },
    });
    expect(seen).toEqual([
      {
        authenticated: true,
        url: '/v1/chat/completions',
        body: {
          model: 'fixture-model',
          messages: input.messages,
          temperature: 0.4,
          max_completion_tokens: 12,
          stream: false,
        },
      },
    ]);
  });

  it('supports a configured legacy token parameter, omitted temperature and unknown usage', async () => {
    const { provider, seen } = await fixture((res) => res.end(JSON.stringify(success)), {
      temperature: false,
      legacy: true,
    });
    expect((await provider.generate(input)).usage).toBeNull();
    expect(seen[0]).toMatchObject({ body: { max_tokens: 12 } });
    expect(seen[0]).not.toMatchObject({ body: { temperature: expect.any(Number) } });
  });

  it('maps OpenAI-compatible tool definitions and tool-call responses', async () => {
    const { provider, seen } = await fixture((res) =>
      res.end(
        JSON.stringify({
          id: 'chat-tool-fixture',
          model: 'fixture-model',
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call-calculator-1',
                    type: 'function',
                    function: {
                      name: 'calculator',
                      arguments: '{"operation":"add","a":128,"b":256}',
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
        }),
      ),
    );
    const result = await provider.generate({
      ...input,
      tools: [
        {
          name: 'calculator',
          description: 'Add finite numbers.',
          inputSchema: {
            type: 'object',
            properties: {
              operation: { type: 'string' },
              a: { type: 'number' },
              b: { type: 'number' },
            },
            required: ['operation', 'a', 'b'],
            additionalProperties: false,
          },
        },
      ],
    });
    expect(result).toMatchObject({
      text: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          toolCallId: 'call-calculator-1',
          toolName: 'calculator',
          argumentsJson: '{"operation":"add","a":128,"b":256}',
        },
      ],
      usage: { totalTokens: 17 },
    });
    expect(seen[0]).toMatchObject({
      body: {
        tool_choice: 'auto',
        tools: [{ type: 'function', function: { name: 'calculator' } }],
      },
    });
  });

  it('replays the same scripted Agent conversation deterministically across runs', async () => {
    const provider = new MockLlmProvider({
      responses: [
        {
          toolCalls: [
            {
              toolCallId: 'calc-1',
              toolName: 'calculator',
              argumentsJson: '{"operation":"add","a":1,"b":2}',
            },
          ],
        },
        { text: 'The answer is 3.' },
      ],
    });
    const tools = [
      {
        name: 'calculator',
        description: 'Add numbers.',
        inputSchema: {
          type: 'object' as const,
          properties: {
            operation: { type: 'string' },
            a: { type: 'number' },
            b: { type: 'number' },
          },
          required: ['operation', 'a', 'b'],
          additionalProperties: false,
        },
      },
    ] as const satisfies readonly import('@agentflow/workflow-core').LlmToolDefinition[];
    const firstToolTurn = await provider.generate({
      ...input,
      tools,
      messages: [{ role: 'user', content: 'Add 1 and 2.' }],
    });
    const firstToolCalls = firstToolTurn.toolCalls ?? [];
    expect(firstToolCalls[0]?.toolName).toBe('calculator');

    const finalTurn = await provider.generate({
      ...input,
      tools,
      messages: [
        { role: 'user', content: 'Add 1 and 2.' },
        { role: 'assistant', content: null, toolCalls: firstToolCalls },
        { role: 'tool', toolCallId: 'calc-1', name: 'calculator', content: '{"value":3}' },
      ],
    });
    expect(finalTurn.text).toBe('The answer is 3.');

    const repeatedFirstTurn = await provider.generate({
      ...input,
      tools,
      messages: [{ role: 'user', content: 'Add 1 and 2.' }],
    });
    expect(repeatedFirstTurn.toolCalls).toEqual(firstToolCalls);
  });

  it.each([
    [401, 'LLM_AUTH_FAILED', false],
    [403, 'LLM_AUTH_FAILED', false],
    [429, 'LLM_RATE_LIMITED', false],
    [404, 'LLM_MODEL_NOT_FOUND', false],
    [422, 'LLM_INVALID_PARAMETERS', false],
    [503, 'LLM_REMOTE_ERROR', true],
    [302, 'LLM_REMOTE_ERROR', true],
  ] as const)(
    'maps HTTP %s without exposing the response body or following a redirect',
    async (status, code, uncertain) => {
      const { provider, seen } = await fixture((res) => {
        res.writeHead(status, { location: '/different' });
        res.end(exampleKey);
      });
      const error = await provider.generate(input).catch((cause: unknown) => cause);
      expect(error).toMatchObject({ code, uncertain, message: code });
      expect(seen).toHaveLength(1);
    },
  );

  it.each(['invalid JSON', '{}', '{"choices":[{"message":{"content":""}}]}', 'x'.repeat(128_001)])(
    'rejects malformed, empty and oversized responses',
    async (body) => {
      const { provider } = await fixture((res) => res.end(body));
      await expect(provider.generate(input)).rejects.toMatchObject({
        code: 'LLM_INVALID_RESPONSE',
        uncertain: true,
      });
    },
  );

  it('bounds an unanswered request', async () => {
    const { provider } = await fixture(() => undefined);
    await expect(provider.generate({ ...input, timeoutMs: 80 })).rejects.toMatchObject({
      code: 'LLM_TIMEOUT',
      uncertain: true,
    });
  });

  it('does not send an already canceled request', async () => {
    const { provider, seen } = await fixture(() => undefined);
    await expect(
      provider.generate({ ...input, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({
      code: 'LLM_CANCELED_BEFORE_SEND',
      uncertain: false,
    });
    expect(seen).toHaveLength(0);
  });

  it('propagates caller cancellation after sending the request', async () => {
    const controller = new AbortController();
    const { provider } = await fixture(() => controller.abort());
    await expect(provider.generate({ ...input, signal: controller.signal })).rejects.toMatchObject({
      code: 'LLM_CALL_INDETERMINATE',
      uncertain: true,
    });
  });

  it('requires an approved public HTTPS origin and explicit provider configuration', () => {
    expect(loadLlmProfile({})).toBeNull();
    expect(loadLlmProfile({ NODE_ENV: 'production', LLM_PROVIDER: 'mock' })).toBeNull();
    expect(() => validateProfile(null, 'default', 0.7)).toThrow('LLM_PROVIDER_NOT_CONFIGURED');
    expect(() =>
      validateProfile(
        {
          id: 'default',
          model: 'fixture',
          provider: new MockLlmProvider(),
          temperature: false,
          timeoutMs: 1000,
        },
        'default',
        0.4,
      ),
    ).toThrow('LLM_INVALID_PARAMETERS');
    for (const baseUrl of [
      'http://127.0.0.1/v1',
      'https://169.254.169.254',
      'https://other.invalid',
      'https://api.openai.com@127.0.0.1',
    ]) {
      expect(
        () =>
          new OpenAICompatibleProvider({
            baseUrl,
            apiKey: exampleKey,
            tokenParameter: 'max_completion_tokens',
            temperature: true,
            allowedOrigins: ['https://api.openai.com', new URL(baseUrl).origin].filter(
              (item) => !item.includes('other'),
            ),
          }),
      ).toThrow('LLM_PROVIDER_NOT_CONFIGURED');
    }
  });
});

describe('explicit Mock provider', () => {
  it('returns deterministic output and can omit usage', async () => {
    const provider = new MockLlmProvider({ omitUsage: true });
    expect(await provider.generate(input)).toEqual(await provider.generate(input));
    expect(await provider.generate(input)).toMatchObject({ text: 'Mock: Alice', usage: null });
  });
  it.each(['LLM_RATE_LIMITED', 'LLM_AUTH_FAILED', 'LLM_REMOTE_ERROR'] as const)(
    'can inject %s',
    async (code) => {
      await expect(
        new MockLlmProvider({ failure: new ProviderError(code) }).generate(input),
      ).rejects.toMatchObject({ code });
    },
  );
});
