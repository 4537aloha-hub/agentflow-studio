import { createHash } from 'node:crypto';
import type { PrismaClient } from '@agentflow/database';
import type { Prisma } from '@agentflow/database/client';
import { containsRunCredentials, redactRunData } from '@agentflow/shared-types';
import { ExecutionError } from '@agentflow/workflow-core';
import type {
  LlmNodeRequest,
  NodeExecutionContext,
  NodeExecutionOutput,
} from '@agentflow/workflow-core';
import { resolveWorkspaceLlmProfile, validateProfile } from './config.js';
import type { LlmProfile } from './config.js';
import { ProviderError } from './provider.js';
import type { LlmResponse, ProviderCode } from './provider.js';
import { fenceRun } from '../run-events.js';

const errors: Record<ProviderCode, string> = {
  LLM_PROVIDER_NOT_CONFIGURED: 'Worker 的模型供应商配置无效或缺失。',
  LLM_MODEL_NOT_FOUND: '模型配置标识或供应商模型不可用。',
  LLM_INVALID_PARAMETERS: '模型参数、提示词长度或敏感信息检查未通过。',
  LLM_AUTH_FAILED: '模型供应商拒绝认证或授权。',
  LLM_RATE_LIMITED: '模型供应商拒绝请求，达到限流阈值。',
  LLM_TIMEOUT: '模型请求超时。',
  LLM_CANCELED_BEFORE_SEND: '模型请求在发送前取消。',
  LLM_NETWORK_ERROR: '模型服务连接失败。',
  LLM_REMOTE_ERROR: '模型供应商请求异常。',
  LLM_INVALID_RESPONSE: '供应商未返回可用文本或响应格式无效。',
  LLM_CALL_INDETERMINATE: '模型调用结果未知。请核对供应商请求和费用记录后决定是否新建运行。',
  LLM_REQUEST_MISMATCH: '当前节点请求和已保存的逻辑调用不一致。',
  LLM_TOOL_CALLING_UNSUPPORTED: '当前 Provider/Profile 未明确启用 Tool Calling。',
};

function failure(code: ProviderCode): never {
  throw new ExecutionError({
    code: code === 'LLM_CANCELED_BEFORE_SEND' ? 'EXECUTION_CANCELED' : code,
    message: errors[code],
  });
}

function safeResponse(response: LlmResponse, apiKey?: string) {
  const safeString = (value: string | null) => {
    if (value === null) return null;
    if (apiKey && value.includes(apiKey)) return '[redacted]';
    return redactRunData(value) as string;
  };
  return {
    text: safeString(response.text)!,
    ...(response.toolCalls
      ? {
          toolCalls: response.toolCalls.map((call) => ({
            toolCallId: safeString(call.toolCallId)!,
            toolName: safeString(call.toolName)!,
            argumentsJson: safeString(call.argumentsJson)!,
          })),
        }
      : {}),
    model: safeString(response.model),
    responseId: safeString(response.responseId),
    requestId: safeString(response.requestId),
    finishReason: safeString(response.finishReason),
    usage: response.usage,
  };
}

function readResponse(value: Prisma.JsonValue): LlmResponse | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.text !== 'string')
    return null;
  const response = value as Record<string, unknown>;
  let toolCalls: LlmResponse['toolCalls'];
  if (response.toolCalls !== undefined) {
    if (!Array.isArray(response.toolCalls)) return null;
    const parsed = response.toolCalls.flatMap((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const row = item as Record<string, unknown>;
      return typeof row.toolCallId === 'string' &&
        typeof row.toolName === 'string' &&
        typeof row.argumentsJson === 'string'
        ? [
            {
              toolCallId: row.toolCallId,
              toolName: row.toolName,
              argumentsJson: row.argumentsJson,
            },
          ]
        : [];
    });
    if (parsed.length !== response.toolCalls.length) return null;
    toolCalls = parsed;
  }
  const rawUsage = response.usage;
  let usage: LlmResponse['usage'] = null;
  if (rawUsage && typeof rawUsage === 'object' && !Array.isArray(rawUsage)) {
    const row = rawUsage as Record<string, unknown>;
    if (
      typeof row.promptTokens === 'number' &&
      typeof row.completionTokens === 'number' &&
      typeof row.totalTokens === 'number'
    )
      usage = {
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        totalTokens: row.totalTokens,
      };
  }
  const nullableString = (key: string) =>
    response[key] === null || response[key] === undefined
      ? null
      : typeof response[key] === 'string'
        ? response[key]
        : null;
  return {
    text: response.text as string,
    ...(toolCalls ? { toolCalls } : {}),
    model: nullableString('model'),
    responseId: nullableString('responseId'),
    requestId: nullableString('requestId'),
    finishReason: nullableString('finishReason'),
    usage,
  };
}

function nodeOutput(
  response: LlmResponse,
  provider: string,
  model: string,
  startedAt: Date,
  finishedAt: Date,
): NodeExecutionOutput {
  if (!response.text.trim()) failure('LLM_INVALID_RESPONSE');
  return {
    ports: { output: { text: response.text } },
    metadata: {
      model: response.model,
      responseId: response.responseId,
      requestId: response.requestId,
      finishReason: response.finishReason,
      usage: response.usage,
      configuredModel: model,
      provider,
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
    },
  };
}

export function createLlmCallExecution(
  db: PrismaClient,
  attempt: number,
  profile: LlmProfile | null,
  workspaceId?: string,
) {
  return async (
    request: LlmNodeRequest,
    context: NodeExecutionContext,
    callId = 'main',
    onResolvedProfile?: (resolved: LlmProfile) => void,
  ): Promise<LlmResponse> => {
    const { runId, nodeId, signal } = context;
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(callId)) failure('LLM_INVALID_PARAMETERS');
    let effectiveProfile: LlmProfile | null;
    try {
      effectiveProfile = await resolveWorkspaceLlmProfile(
        db,
        workspaceId,
        request.modelProfileId,
        profile,
      );
    } catch (error) {
      if (error instanceof ProviderError) failure(error.code);
      throw error;
    }
    const key = { runId_nodeId_callId: { runId, nodeId, callId } };
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const reservation = await db.$transaction(async (tx) => {
      const run = await fenceRun(tx, runId, attempt);
      if (run.cancelRequestedAt || signal.aborted) failure('LLM_CANCELED_BEFORE_SEND');
      const row = await tx.llmCall.findUnique({ where: key });
      if (row) return { row, profile: null };
      if (context.remainingMs < 1) failure('LLM_TIMEOUT');
      if (
        request.messages.some((message) => {
          const texts: string[] = [];
          if (typeof message.content === 'string') texts.push(message.content);
          if ('toolCalls' in message && Array.isArray(message.toolCalls)) {
            for (const call of message.toolCalls) {
              if (typeof call.argumentsJson === 'string') texts.push(call.argumentsJson);
            }
          }
          return texts.some(
            (text) =>
              containsRunCredentials(text) ||
              (effectiveProfile?.apiKey && text.includes(effectiveProfile.apiKey)),
          );
        }) ||
        Buffer.byteLength(JSON.stringify(request.messages)) > 48_000
      )
        failure('LLM_INVALID_PARAMETERS');
      let verified: LlmProfile;
      try {
        verified = validateProfile(effectiveProfile, request.modelProfileId, request.temperature);
      } catch (error) {
        if (error instanceof ProviderError) failure(error.code);
        throw error;
      }
      onResolvedProfile?.(verified);
      if (
        request.tools?.length &&
        (verified.toolCalling !== true || !verified.provider.supportsToolCalls)
      )
        failure('LLM_TOOL_CALLING_UNSUPPORTED');
      const created = await tx.llmCall.create({
        data: {
          runId,
          nodeId,
          callId,
          attempt,
          requestHash,
          provider: verified.provider.kind,
          model: verified.model,
        },
      });
      return { row: created, profile: verified };
    });
    const { row, profile: selected } = reservation;
    if (row.requestHash !== requestHash) failure('LLM_REQUEST_MISMATCH');
    if (!selected) {
      if (row.status === 'succeeded' && row.finishedAt) {
        const stored = readResponse(row.response);
        if (stored) return stored;
        failure('LLM_INVALID_RESPONSE');
      }
      if (row.status === 'failed' && row.errorCode && Object.hasOwn(errors, row.errorCode))
        failure(row.errorCode as ProviderCode);
      failure('LLM_CALL_INDETERMINATE');
    }

    let response: ReturnType<typeof safeResponse> | undefined;
    let providerError: ProviderError | undefined;
    try {
      const timeoutMs = Math.min(selected.timeoutMs, context.remainingMs);
      if (signal.aborted) throw new ProviderError('LLM_CANCELED_BEFORE_SEND');
      if (timeoutMs < 1) throw new ProviderError('LLM_TIMEOUT');
      const result = await selected.provider.generate({
        ...request,
        model: selected.model,
        timeoutMs,
        signal,
      });
      if (
        Buffer.byteLength(JSON.stringify(result)) > 64_000 ||
        (!result.toolCalls?.length && !result.text.trim()) ||
        (result.toolCalls?.length && !request.tools?.length)
      )
        throw new ProviderError(
          result.toolCalls?.length && !request.tools?.length
            ? 'LLM_TOOL_CALLING_UNSUPPORTED'
            : 'LLM_INVALID_RESPONSE',
        );
      response = safeResponse(result, selected.apiKey);
    } catch (error) {
      providerError =
        error instanceof ProviderError ? error : new ProviderError('LLM_CALL_INDETERMINATE', true);
    }
    const finishedAt = new Date();
    await db.$transaction(async (tx) => {
      await fenceRun(tx, runId, attempt);
      const updated = await tx.llmCall.updateMany({
        where: { runId, nodeId, callId, attempt, status: 'in_flight' },
        data: response
          ? { status: 'succeeded', response: response as Prisma.InputJsonValue, finishedAt }
          : {
              status: providerError?.uncertain ? 'indeterminate' : 'failed',
              errorCode: providerError?.code ?? 'LLM_CALL_INDETERMINATE',
              finishedAt,
            },
      });
      if (updated.count !== 1) throw new Error('Model call reservation lost.');
    });
    if (response) {
      const parsed = readResponse(response as Prisma.JsonValue);
      if (parsed) return parsed;
    }
    if (providerError?.uncertain) failure('LLM_CALL_INDETERMINATE');
    failure(providerError?.code ?? 'LLM_CALL_INDETERMINATE');
  };
}

export function createLlmExecution(
  db: PrismaClient,
  attempt: number,
  profile: LlmProfile | null,
  workspaceId?: string,
) {
  const execute = createLlmCallExecution(db, attempt, profile, workspaceId);
  return async (
    request: LlmNodeRequest,
    context: NodeExecutionContext,
    callId = 'main',
  ): Promise<NodeExecutionOutput> => {
    const startedAt = new Date();
    let resolved: LlmProfile | null = profile;
    const response = await execute(request, context, callId, (selected) => {
      resolved = selected;
    });
    return nodeOutput(
      response,
      resolved?.provider.kind ?? 'unknown',
      response.model ?? resolved?.model ?? '',
      startedAt,
      new Date(),
    );
  };
}
