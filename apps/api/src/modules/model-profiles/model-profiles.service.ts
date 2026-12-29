import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  ModelProfileListResponse,
  ModelProfileRecord,
  ModelProfileTestResult,
  RuntimeEnvModelSummary,
} from '@agentflow/shared-types';
import { API_ENVIRONMENT, type ApiEnvironment } from '../../config/environment.js';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  CreateModelProfileDto,
  TestModelConnectionDto,
  UpdateModelProfileDto,
} from './model-profiles.dto.js';
import {
  decryptModelApiKey,
  encryptModelApiKey,
  maskModelApiKey,
  validateModelBaseUrl,
} from './model-profiles.crypto.js';

function readRuntimeEnvSummary(env: NodeJS.ProcessEnv = process.env): RuntimeEnvModelSummary {
  const provider = env.LLM_PROVIDER?.trim() || 'unconfigured';
  const profileKey = env.LLM_PROFILE_ID?.trim() || 'default';
  const model = env.LLM_DEFAULT_MODEL?.trim() || (provider === 'mock' ? 'mock-model' : null);
  const configured =
    provider === 'mock' ||
    (provider === 'openai-compatible' &&
      Boolean(env.LLM_API_KEY?.trim()) &&
      Boolean(env.LLM_BASE_URL?.trim()) &&
      Boolean(model));
  return {
    configured,
    profileKey,
    provider,
    model,
    toolCallingSupported: provider === 'mock' || env.LLM_TOOL_CALLING_SUPPORTED === 'true',
  };
}

function toRecord(row: {
  id: string;
  workspaceId: string;
  profileKey: string;
  name: string;
  provider: 'mock' | 'openai_compatible';
  model: string;
  baseUrl: string | null;
  apiKeyEncrypted: string | null;
  apiKeyMasked: string | null;
  temperatureMode: string;
  tokenParameter: string;
  timeoutMs: number;
  toolCallingSupported: boolean;
  inputPricePerMillionUsd: number | null;
  outputPricePerMillionUsd: number | null;
  isDefault: boolean;
  enabled: boolean;
  lastTestedAt: Date | null;
  lastTestStatus: string | null;
  lastTestMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ModelProfileRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    profileKey: row.profileKey,
    name: row.name,
    provider: row.provider,
    model: row.model,
    baseUrl: row.baseUrl,
    hasApiKey: Boolean(row.apiKeyEncrypted),
    apiKeyMasked: row.apiKeyMasked,
    temperatureMode: row.temperatureMode === 'omit' ? 'omit' : 'send',
    tokenParameter: row.tokenParameter === 'max_tokens' ? 'max_tokens' : 'max_completion_tokens',
    timeoutMs: row.timeoutMs,
    toolCallingSupported: row.toolCallingSupported,
    inputPricePerMillionUsd: row.inputPricePerMillionUsd,
    outputPricePerMillionUsd: row.outputPricePerMillionUsd,
    isDefault: row.isDefault,
    enabled: row.enabled,
    lastTestedAt: row.lastTestedAt ? row.lastTestedAt.toISOString() : null,
    lastTestStatus:
      row.lastTestStatus === 'ok' || row.lastTestStatus === 'failed' ? row.lastTestStatus : null,
    lastTestMessage: row.lastTestMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class ModelProfilesService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment,
  ) {}

  private allowLoopbackInTest(): boolean {
    return this.environment.nodeEnv === 'test' && process.env.LLM_TEST_LOOPBACK === '1';
  }

  async list(workspaceId: string): Promise<ModelProfileListResponse> {
    const items = await this.database.client.modelProfile.findMany({
      where: { workspaceId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }, { profileKey: 'asc' }],
    });
    return {
      items: items.map(toRecord),
      runtimeEnvProfile: readRuntimeEnvSummary(),
    };
  }

  async create(
    workspaceId: string,
    userId: string,
    dto: CreateModelProfileDto,
  ): Promise<ModelProfileRecord> {
    const client = this.database.client;
    const duplicate = await client.modelProfile.findUnique({
      where: { workspaceId_profileKey: { workspaceId, profileKey: dto.profileKey } },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException({
        code: 'MODEL_PROFILE_KEY_CONFLICT',
        message: `模型标识 "${dto.profileKey}" 在当前工作空间中已存在。`,
      });
    }

    let normalizedBaseUrl: string | null = null;
    if (dto.provider === 'openai_compatible') {
      if (!dto.baseUrl?.trim()) {
        throw new UnprocessableEntityException({
          code: 'MODEL_BASE_URL_REQUIRED',
          message: 'OpenAI-compatible 供应商必须填写合法的 HTTPS Base URL。',
        });
      }
      const checked = validateModelBaseUrl(dto.baseUrl, {
        allowLoopbackInTest: this.allowLoopbackInTest(),
      });
      if (!checked.ok) {
        throw new UnprocessableEntityException({
          code: 'INVALID_MODEL_BASE_URL',
          message: checked.message,
        });
      }
      normalizedBaseUrl = checked.normalizedUrl;
    }

    const plainKey = dto.apiKey?.trim() || '';
    if (plainKey && /[\r\n]/.test(plainKey)) {
      throw new BadRequestException({
        code: 'INVALID_API_KEY',
        message: 'API Key 不能包含换行符。',
      });
    }
    const apiKeyEncrypted =
      dto.provider === 'openai_compatible' && plainKey
        ? encryptModelApiKey(plainKey, this.environment.jwtSecret)
        : null;
    const apiKeyMasked =
      dto.provider === 'openai_compatible' && plainKey ? maskModelApiKey(plainKey) : null;

    const created = await client.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.modelProfile.updateMany({
          where: { workspaceId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.modelProfile.create({
        data: {
          workspaceId,
          profileKey: dto.profileKey,
          name: dto.name,
          provider: dto.provider,
          model: dto.model,
          baseUrl: normalizedBaseUrl,
          apiKeyEncrypted,
          apiKeyMasked,
          temperatureMode: dto.temperatureMode ?? 'send',
          tokenParameter: dto.tokenParameter ?? 'max_completion_tokens',
          timeoutMs: dto.timeoutMs ?? 15_000,
          toolCallingSupported: dto.toolCallingSupported ?? dto.provider === 'mock',
          inputPricePerMillionUsd: dto.inputPricePerMillionUsd ?? null,
          outputPricePerMillionUsd: dto.outputPricePerMillionUsd ?? null,
          isDefault: dto.isDefault ?? false,
          enabled: dto.enabled ?? true,
          createdById: userId,
          updatedById: userId,
        },
      });
    });

    return toRecord(created);
  }

  async update(
    workspaceId: string,
    profileId: string,
    userId: string,
    dto: UpdateModelProfileDto,
  ): Promise<ModelProfileRecord> {
    const client = this.database.client;
    const existing = await client.modelProfile.findFirst({
      where: { id: profileId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'MODEL_PROFILE_NOT_FOUND',
        message: '模型配置不存在。',
      });
    }

    const nextProvider = dto.provider ?? existing.provider;
    let nextBaseUrl = dto.baseUrl !== undefined ? dto.baseUrl : existing.baseUrl;
    if (nextProvider === 'openai_compatible') {
      if (!nextBaseUrl?.trim()) {
        throw new UnprocessableEntityException({
          code: 'MODEL_BASE_URL_REQUIRED',
          message: 'OpenAI-compatible 供应商必须填写合法的 HTTPS Base URL。',
        });
      }
      const checked = validateModelBaseUrl(nextBaseUrl, {
        allowLoopbackInTest: this.allowLoopbackInTest(),
      });
      if (!checked.ok) {
        throw new UnprocessableEntityException({
          code: 'INVALID_MODEL_BASE_URL',
          message: checked.message,
        });
      }
      nextBaseUrl = checked.normalizedUrl;
    } else {
      nextBaseUrl = null;
    }

    let apiKeyEncrypted = existing.apiKeyEncrypted;
    let apiKeyMasked = existing.apiKeyMasked;
    if (nextProvider === 'mock' || dto.clearApiKey) {
      apiKeyEncrypted = null;
      apiKeyMasked = null;
    } else if (dto.apiKey?.trim()) {
      const plainKey = dto.apiKey.trim();
      if (/[\r\n]/.test(plainKey)) {
        throw new BadRequestException({
          code: 'INVALID_API_KEY',
          message: 'API Key 不能包含换行符。',
        });
      }
      apiKeyEncrypted = encryptModelApiKey(plainKey, this.environment.jwtSecret);
      apiKeyMasked = maskModelApiKey(plainKey);
    }

    const updated = await client.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.modelProfile.updateMany({
          where: { workspaceId, isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });
      }
      return tx.modelProfile.update({
        where: { id: existing.id },
        data: {
          name: dto.name ?? existing.name,
          provider: nextProvider,
          model: dto.model ?? existing.model,
          baseUrl: nextBaseUrl,
          apiKeyEncrypted,
          apiKeyMasked,
          temperatureMode: dto.temperatureMode ?? existing.temperatureMode,
          tokenParameter: dto.tokenParameter ?? existing.tokenParameter,
          timeoutMs: dto.timeoutMs ?? existing.timeoutMs,
          toolCallingSupported: dto.toolCallingSupported ?? existing.toolCallingSupported,
          inputPricePerMillionUsd:
            dto.inputPricePerMillionUsd !== undefined
              ? dto.inputPricePerMillionUsd
              : existing.inputPricePerMillionUsd,
          outputPricePerMillionUsd:
            dto.outputPricePerMillionUsd !== undefined
              ? dto.outputPricePerMillionUsd
              : existing.outputPricePerMillionUsd,
          isDefault: dto.isDefault ?? existing.isDefault,
          enabled: dto.enabled ?? existing.enabled,
          updatedById: userId,
        },
      });
    });

    return toRecord(updated);
  }

  async remove(workspaceId: string, profileId: string): Promise<void> {
    const existing = await this.database.client.modelProfile.findFirst({
      where: { id: profileId, workspaceId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'MODEL_PROFILE_NOT_FOUND',
        message: '模型配置不存在。',
      });
    }
    await this.database.client.modelProfile.delete({ where: { id: existing.id } });
  }

  async testDraftConnection(
    workspaceId: string,
    dto: TestModelConnectionDto,
  ): Promise<ModelProfileTestResult> {
    const startedAt = Date.now();
    const testedAt = new Date();
    const result = (ok: boolean, message: string): ModelProfileTestResult => ({
      ok,
      provider: dto.provider,
      model: dto.model,
      latencyMs: Math.max(1, Date.now() - startedAt),
      status: ok ? 'ok' : 'failed',
      message,
      testedAt: testedAt.toISOString(),
    });

    if (dto.provider === 'mock') {
      return result(true, `Mock 模拟配置有效（模型：${dto.model}），未发起外部请求。`);
    }
    if (!dto.baseUrl?.trim()) return result(false, '请填写接口地址。');

    const checked = validateModelBaseUrl(dto.baseUrl, {
      allowLoopbackInTest: this.allowLoopbackInTest(),
    });
    if (!checked.ok) {
      throw new UnprocessableEntityException({
        code: 'INVALID_MODEL_BASE_URL',
        message: checked.message,
      });
    }

    let plainKey = dto.apiKey?.trim() ?? '';
    if (!plainKey && dto.profileId) {
      const savedProfile = await this.database.client.modelProfile.findFirst({
        where: { id: dto.profileId, workspaceId, provider: 'openai_compatible' },
        select: { apiKeyEncrypted: true },
      });
      if (savedProfile?.apiKeyEncrypted) {
        try {
          plainKey = decryptModelApiKey(savedProfile.apiKeyEncrypted, this.environment.jwtSecret);
        } catch {
          return result(false, '服务端密钥解密失败，请重新录入 API Key。');
        }
      }
    }
    if (!plainKey) return result(false, '请填写 API Key。');
    if (/[\r\n]/.test(plainKey)) {
      throw new BadRequestException({
        code: 'INVALID_API_KEY',
        message: 'API Key 不能包含换行符。',
      });
    }

    try {
      const response = await fetch(`${checked.normalizedUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${plainKey}`,
          Accept: 'application/json',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(dto.timeoutMs ?? 15_000, 8_000)),
      });
      if (response.ok) {
        return result(
          true,
          `接口可达；模型 ID「${dto.model}」格式有效（HTTP ${response.status}）。`,
        );
      }
      if (response.status === 401 || response.status === 403) {
        return result(false, `供应商拒绝认证（HTTP ${response.status}），请检查 API Key。`);
      }
      return result(false, `供应商返回异常状态（HTTP ${response.status}）。`);
    } catch {
      return result(false, '无法连接模型供应商端点（超时或网络不可达）。');
    }
  }

  async testConnection(workspaceId: string, profileId: string): Promise<ModelProfileTestResult> {
    const profile = await this.database.client.modelProfile.findFirst({
      where: { id: profileId, workspaceId },
    });
    if (!profile) {
      throw new NotFoundException({
        code: 'MODEL_PROFILE_NOT_FOUND',
        message: '模型配置不存在。',
      });
    }

    const startedAt = Date.now();
    let ok = false;
    let message = '';

    if (profile.provider === 'mock') {
      ok = true;
      message = `Mock 受控模拟供应商已就绪（模型：${profile.model}，不发起外部网络请求）。`;
    } else if (!profile.baseUrl) {
      ok = false;
      message = '未配置供应商 Base URL。';
    } else if (!profile.apiKeyEncrypted) {
      ok = false;
      message = '未配置加密 API Key，请先填写并保存密钥后再测试连通性。';
    } else {
      const checked = validateModelBaseUrl(profile.baseUrl, {
        allowLoopbackInTest: this.allowLoopbackInTest(),
      });
      if (!checked.ok) {
        ok = false;
        message = checked.message;
      } else {
        let plainKey: string;
        try {
          plainKey = decryptModelApiKey(profile.apiKeyEncrypted, this.environment.jwtSecret);
        } catch {
          ok = false;
          message = '服务端密钥解密失败，请重新录入 API Key。';
          plainKey = '';
        }
        if (plainKey) {
          try {
            const probeUrl = `${checked.normalizedUrl}/models`;
            const response = await fetch(probeUrl, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${plainKey}`,
                Accept: 'application/json',
              },
              redirect: 'manual',
              signal: AbortSignal.timeout(Math.min(profile.timeoutMs, 8_000)),
            });
            if (response.ok) {
              ok = true;
              message = `供应商连通正常（HTTP ${response.status}，端点 /models 可达）。`;
            } else if (response.status === 401 || response.status === 403) {
              ok = false;
              message = `供应商拒绝认证（HTTP ${response.status}），请检查 API Key 是否有效。`;
            } else {
              ok = false;
              message = `供应商返回异常状态（HTTP ${response.status}）。`;
            }
          } catch {
            ok = false;
            message = '无法连接模型供应商端点（超时或网络不可达）。';
          }
        }
      }
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const testedAt = new Date();
    const status = ok ? 'ok' : 'failed';

    await this.database.client.modelProfile.update({
      where: { id: profile.id },
      data: {
        lastTestedAt: testedAt,
        lastTestStatus: status,
        lastTestMessage: message.slice(0, 300),
      },
    });

    return {
      ok,
      provider: profile.provider,
      model: profile.model,
      latencyMs,
      status,
      message,
      testedAt: testedAt.toISOString(),
    };
  }
}
