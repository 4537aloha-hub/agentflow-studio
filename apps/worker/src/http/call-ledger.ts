import { createHash } from 'node:crypto';
import { Prisma } from '@agentflow/database/client';
import type { PrismaClient } from '@agentflow/database';
import { redactRunData } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import { ExecutionError } from '@agentflow/workflow-core';
import type {
  HttpNodeRequest,
  HttpNodeResponse,
  NodeExecutionContext,
} from '@agentflow/workflow-core';
import { fenceRun } from '../run-events.js';
import { SafeHttpClient, SafeHttpError } from './safe-http-client.js';

const safeMessages = {
  HTTP_URL_NOT_ALLOWED: 'HTTP 目标不在服务端批准的 HTTPS 来源列表中。',
  HTTP_SSRF_BLOCKED: 'HTTP 目标解析到非公网地址，已阻止请求。',
  HTTP_DNS_VALIDATION_FAILED: '无法安全验证 HTTP 目标的 DNS 地址。',
  HTTP_REDIRECT_BLOCKED: 'HTTP 目标返回了重定向；当前策略不跟随重定向。',
  HTTP_TIMEOUT: 'HTTP 请求超过节点超时限制。',
  HTTP_RESPONSE_TOO_LARGE: 'HTTP 响应超过允许的大小。',
  HTTP_INVALID_RESPONSE: 'HTTP 响应格式或内容编码不受支持。',
  HTTP_NETWORK_ERROR: 'HTTP 目标连接失败。',
  HTTP_CALL_INDETERMINATE: 'HTTP 请求结果未知；为避免重复副作用，系统不会自动重发。',
  HTTP_REQUEST_MISMATCH: '节点配置与已登记的 HTTP 调用不一致。',
  HTTP_PROVIDER_NOT_CONFIGURED: 'Worker 未配置 HTTP 执行器。',
  HTTP_INVALID_CONFIG: 'HTTP 节点配置未通过安全校验。',
  HTTP_NON_SUCCESS_STATUS: 'HTTP 请求返回了非成功状态码。',
} satisfies Partial<Record<import('@agentflow/workflow-core').ExecutionIssue['code'], string>>;

function throwExecutionError(code: keyof typeof safeMessages, nodeId: string): never {
  throw new ExecutionError({ code, nodeId, message: safeMessages[code] });
}

function jsonValue(value: JsonValue, exactSecret?: string): Prisma.InputJsonValue {
  return redactRunData(value, exactSecret) as Prisma.InputJsonValue;
}

function responseFromJson(value: Prisma.JsonValue): HttpNodeResponse | null {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.statusCode !== 'number' ||
    typeof value.durationMs !== 'number' ||
    typeof value.text !== 'string' ||
    value.body === undefined ||
    value.headers === null ||
    typeof value.headers !== 'object' ||
    Array.isArray(value.headers)
  )
    return null;
  return {
    statusCode: value.statusCode,
    durationMs: value.durationMs,
    text: value.text,
    body: value.body as JsonValue,
    headers: value.headers as Record<string, string>,
  };
}

export function createHttpExecution(
  db: PrismaClient,
  attempt: number,
  client: SafeHttpClient,
  exactSecret?: string,
) {
  return async (
    request: HttpNodeRequest,
    context: NodeExecutionContext,
    callId = 'main',
  ): Promise<HttpNodeResponse> => {
    const { runId, nodeId, signal } = context;
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      throwExecutionError('HTTP_URL_NOT_ALLOWED', nodeId);
    }
    const targetOrigin = url.origin;
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(callId))
      throwExecutionError('HTTP_INVALID_CONFIG', nodeId);
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const key = { runId_nodeId_callId: { runId, nodeId, callId } };
    const reservation = await db.$transaction(async (tx) => {
      const run = await fenceRun(tx, runId, attempt);
      if (run.cancelRequestedAt || signal.aborted)
        throwExecutionError('HTTP_NETWORK_ERROR', nodeId);
      if (context.remainingMs < 1) throwExecutionError('HTTP_TIMEOUT', nodeId);
      const existing = await tx.httpCall.findUnique({ where: key });
      if (existing) return { row: existing, created: false };
      return {
        row: await tx.httpCall.create({
          data: {
            runId,
            nodeId,
            callId,
            attempt,
            requestHash,
            method: request.method,
            targetOrigin,
          },
        }),
        created: true,
      };
    });
    const { row } = reservation;

    if (
      row.requestHash !== requestHash ||
      row.method !== request.method ||
      row.targetOrigin !== targetOrigin
    ) {
      throwExecutionError('HTTP_REQUEST_MISMATCH', nodeId);
    }
    if (row.status === 'succeeded') {
      const restored = responseFromJson(row.response);
      if (!restored) throwExecutionError('HTTP_INVALID_RESPONSE', nodeId);
      return restored;
    }
    if (row.status === 'failed' && row.errorCode) {
      const code = row.errorCode as keyof typeof safeMessages;
      throwExecutionError(Object.hasOwn(safeMessages, code) ? code : 'HTTP_NETWORK_ERROR', nodeId);
    }
    if (!reservation.created || row.status !== 'in_flight' || row.attempt !== attempt) {
      throwExecutionError('HTTP_CALL_INDETERMINATE', nodeId);
    }

    let response: HttpNodeResponse;
    try {
      const timeoutMs = Math.min(request.timeoutMs, context.remainingMs);
      if (timeoutMs < 1 || signal.aborted) throw new SafeHttpError('HTTP_TIMEOUT');
      response = await client.send({ ...request, timeoutMs }, signal);
    } catch (error) {
      const safeError =
        error instanceof SafeHttpError ? error : new SafeHttpError('HTTP_CALL_INDETERMINATE', true);
      const code = safeError.uncertain ? 'HTTP_CALL_INDETERMINATE' : safeError.code;
      const finishedAt = new Date();
      await db.$transaction(async (tx) => {
        await fenceRun(tx, runId, attempt);
        const updated = await tx.httpCall.updateMany({
          where: { runId, nodeId, callId, attempt, status: 'in_flight', requestHash },
          data: {
            status: safeError.uncertain ? 'indeterminate' : 'failed',
            finishedAt,
            errorCode: code,
          },
        });
        if (updated.count !== 1) throw new Error('HTTP call reservation lost.');
      });
      throwExecutionError(code, nodeId);
    }

    const stored: JsonValue = {
      statusCode: response.statusCode,
      durationMs: response.durationMs,
      text: response.text,
      body: response.body,
      headers: { ...response.headers },
    };
    const finishedAt = new Date();
    await db.$transaction(async (tx) => {
      await fenceRun(tx, runId, attempt);
      const updated = await tx.httpCall.updateMany({
        where: { runId, nodeId, callId, attempt, status: 'in_flight', requestHash },
        data: {
          status: 'succeeded',
          statusCode: response.statusCode,
          response: jsonValue(stored, exactSecret),
          finishedAt,
        },
      });
      if (updated.count !== 1) throw new Error('HTTP call reservation lost.');
    });
    return response;
  };
}
