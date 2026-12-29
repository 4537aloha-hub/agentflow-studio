import { createDecipheriv, createHash } from 'node:crypto';
import type { PrismaClient } from '@agentflow/database';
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decryptWorkspaceModelApiKey(ciphertext: string, secretSeed: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  }
  const [, ivHex, tagHex, dataHex] = parts;
  const key = createHash('sha256').update(`agentflow:model-profile-key:${secretSeed}`).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex!, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex!, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

export async function resolveWorkspaceLlmProfile(
  db: PrismaClient,
  workspaceId: string | undefined,
  modelProfileId: string,
  fallbackProfile: LlmProfile | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LlmProfile | null> {
  if (!workspaceId) return fallbackProfile;
  const requested = modelProfileId.trim() || 'default';
  const row =
    requested === 'default'
      ? await db.modelProfile.findFirst({
          where: { workspaceId, enabled: true, isDefault: true },
          orderBy: { updatedAt: 'desc' },
        })
      : await db.modelProfile.findFirst({
          where: {
            workspaceId,
            enabled: true,
            ...(UUID_PATTERN.test(requested)
              ? { OR: [{ profileKey: requested }, { id: requested }] }
              : { profileKey: requested }),
          },
        });

  if (!row) {
    return fallbackProfile;
  }

  const timeoutMs = Math.min(Math.max(row.timeoutMs || 15_000, 100), 45_000);
  const temperature = row.temperatureMode !== 'omit';

  if (row.provider === 'mock') {
    if (env.NODE_ENV === 'production') {
      throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
    }
    return {
      id: requested,
      model: row.model,
      timeoutMs,
      temperature,
      toolCalling: row.toolCallingSupported,
      provider: new MockLlmProvider(),
    };
  }

  const jwtSecret = env.AUTH_JWT_SECRET?.trim() || env.JWT_SECRET?.trim();
  if (!row.baseUrl || !row.apiKeyEncrypted || !jwtSecret) {
    throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  }

  let apiKey: string;
  try {
    apiKey = decryptWorkspaceModelApiKey(row.apiKeyEncrypted, jwtSecret).trim();
  } catch {
    throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  }
  if (!apiKey || /[\r\n]/.test(apiKey) || row.model.includes(apiKey)) {
    throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  }

  let origin: string;
  try {
    origin = new URL(row.baseUrl).origin;
  } catch {
    throw new ProviderError('LLM_PROVIDER_NOT_CONFIGURED');
  }

  const tokenParameter =
    row.tokenParameter === 'max_tokens' ? 'max_tokens' : 'max_completion_tokens';
  const provider = new OpenAICompatibleProvider({
    apiKey,
    baseUrl: row.baseUrl,
    tokenParameter,
    temperature,
    allowedOrigins: [origin],
    allowLoopbackTest: env.NODE_ENV === 'test' && env.LLM_TEST_LOOPBACK === '1',
  });

  return {
    id: requested,
    model: row.model,
    timeoutMs,
    temperature,
    toolCalling: row.toolCallingSupported,
    provider,
    apiKey,
  };
}
