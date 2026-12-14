import { OpenAICompatibleProvider } from './openai-compatible.js';
import { MockLlmProvider, ProviderError } from './provider.js';
import type { LlmProvider } from './provider.js';

function mockAgentResponses(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === 'production') return undefined;
  const scenario = env.LLM_MOCK_AGENT_SCENARIO;
  if (!scenario) return undefined;
  if (scenario === 'calculator-128-256') {
    return [
      {
        toolCalls: [
          {
            toolCallId: 'mock-calculator-1',
            toolName: 'calculator',
            argumentsJson: '{"operation":"add","a":128,"b":256}',
          },
        ],
      },
      { text: '128 + 256 = 384。' },
    ] as const;
  }
  if (scenario === 'calculator-http') {
    const url = env.AGENT_MOCK_HTTP_URL?.trim();
    if (!url || Buffer.byteLength(url) > 2_048) return undefined;
    return [
      {
        toolCalls: [
          {
            toolCallId: 'mock-calculator-1',
            toolName: 'calculator',
            argumentsJson: '{"operation":"add","a":128,"b":256}',
          },
        ],
      },
      {
        toolCalls: [
          {
            toolCallId: 'mock-http-1',
            toolName: 'http_get',
            argumentsJson: JSON.stringify({ url }),
          },
        ],
      },
      { text: '已使用 Calculator 得到 384，并读取了批准的 HTTP fixture。' },
    ] as const;
  }
  return undefined;
}

export interface LlmProfile {
  id: string;
  model: string;
  provider: LlmProvider;
  timeoutMs: number;
  temperature: boolean;
  toolCalling?: boolean;
  apiKey?: string;
}

export function loadLlmProfile(env: NodeJS.ProcessEnv = process.env): LlmProfile | null {
  const id = env.LLM_PROFILE_ID ?? 'default';
  const model = env.LLM_DEFAULT_MODEL ?? (env.LLM_PROVIDER === 'mock' ? 'mock-model' : '');
  const timeoutMs = Number(env.LLM_REQUEST_TIMEOUT_MS ?? '15000');
  const temperature = env.LLM_TEMPERATURE_MODE !== 'omit';
  const tokenParameter = env.LLM_TOKEN_PARAMETER ?? 'max_completion_tokens';
  const valid = /^[A-Za-z0-9._:/-]{1,160}$/;
  if (
    !valid.test(id) ||
    !valid.test(model) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 100 ||
    timeoutMs > 45_000 ||
    (tokenParameter !== 'max_tokens' && tokenParameter !== 'max_completion_tokens') ||
    (env.LLM_TEMPERATURE_MODE !== undefined && !['send', 'omit'].includes(env.LLM_TEMPERATURE_MODE))
  )
    return null;
  if (env.LLM_PROVIDER === 'mock' && env.NODE_ENV !== 'production') {
    const responses = mockAgentResponses(env);
    const delayMs = Number(env.LLM_MOCK_DELAY_MS ?? '0');
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 40_000) return null;
    return {
      id,
      model,
      timeoutMs,
      temperature,
      toolCalling: true,
      provider: new MockLlmProvider({
        ...(delayMs ? { delayMs } : {}),
        ...(responses ? { responses } : {}),
      }),
    };
  }
  const apiKey = env.LLM_API_KEY?.trim();
  if (
    env.LLM_PROVIDER !== 'openai-compatible' ||
    !apiKey ||
    /[\r\n]/.test(apiKey) ||
    !env.LLM_BASE_URL ||
    model.includes(apiKey) ||
    id.includes(apiKey)
  )
    return null;
  try {
    const provider = new OpenAICompatibleProvider({
      apiKey,
      baseUrl: env.LLM_BASE_URL,
      tokenParameter,
      temperature,
      allowedOrigins: (env.LLM_ALLOWED_ORIGINS ?? 'https://api.openai.com')
        .split(',')
        .map((item) => item.trim()),
      allowLoopbackTest: env.NODE_ENV === 'test' && env.LLM_TEST_LOOPBACK === '1',
    });
    return {
      id,
      model,
      timeoutMs,
      temperature,
      toolCalling: env.LLM_TOOL_CALLING_SUPPORTED === 'true',
      provider,
      apiKey,
    };
  } catch {
    return null;
  }
}

export function validateProfile(
  profile: LlmProfile | null,
  id: string,
  temperature: number,
): LlmProfile {
  if (!profile) throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  if (profile.id !== id) throw new ProviderError('LLM_MODEL_NOT_FOUND');
  if (!profile.temperature && temperature !== 0.7)
    throw new ProviderError('LLM_INVALID_PARAMETERS');
  return profile;
}
