import { Prisma } from '@agentflow/database/client';
import { lockWorkflowRun } from '@agentflow/database';
import { setTimeout as delay } from 'node:timers/promises';
import type { PrismaClient } from '@agentflow/database';
import type { RunEvent } from '@agentflow/event-protocol';
import { RUN_LEASE_MS, RUN_MAX_ATTEMPTS } from '@agentflow/run-queue';
import { redactRunData } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import { AGENT_NODE_TYPE } from '@agentflow/node-contracts';
import {
  compileWorkflow,
  executeWorkflow,
  ExecutionError,
  ExecutionPaused,
} from '@agentflow/workflow-core';
import type { NodeExecutionRecord } from '@agentflow/workflow-core';
import { createLlmExecution } from './llm/call-ledger.js';
import { createLlmCallExecution } from './llm/call-ledger.js';
import type { LlmProfile } from './llm/config.js';
import { createHttpExecution } from './http/call-ledger.js';
import type { SafeHttpClient } from './http/safe-http-client.js';
import { createKnowledgeExecution } from './knowledge/retrieval.js';
import { appendRunEvents, fenceRun } from './run-events.js';
import { createAgentToolRegistry } from './agent/tool-registry.js';
import type { AgentToolApprovalPolicy } from './agent/tool-registry.js';
import { createAgentExecutor } from './agent/executor.js';
import {
  approvalCheckpointMatches,
  createApprovalPersistence,
} from './agent/approval-persistence.js';
import { createAgentStepLedger } from './agent/step-ledger.js';

const lostLease = {
  code: 'WORKER_ATTEMPTS_EXHAUSTED',
  message: '运行在有限次 Worker 恢复后仍未完成。',
};
const interruptedNode = {
  code: 'WORKER_ATTEMPT_INTERRUPTED',
  message: '本次执行尝试因 Worker 租约结束而中断。',
};
const uncertainCall = {
  code: 'LLM_CALL_INDETERMINATE',
  message: '模型调用结果未知。请核对供应商记录和费用后决定是否新建运行。',
};
const uncertainHttpCall = {
  code: 'HTTP_CALL_INDETERMINATE',
  message: 'HTTP 请求结果未知；为避免重复副作用，系统不会自动重发。',
};
const invalidSnapshot = { code: 'INVALID_SNAPSHOT', message: '持久化快照无法编译。' };

function agentReply(
  result: Awaited<ReturnType<typeof executeWorkflow>> | null,
  exactSecret?: string,
) {
  if (!result) return null;
  const record = [...result.nodes]
    .reverse()
    .find((node) => node.type === AGENT_NODE_TYPE && node.status === 'succeeded');
  const value = record?.output?.result;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const text = (value as Record<string, JsonValue>).result;
  if (typeof text !== 'string') return null;
  const safe = bounded(text, exactSecret);
  return typeof safe === 'string' ? safe : null;
}

function bounded(value: JsonValue, exactSecret?: string): JsonValue {
  const safe = redactRunData(value, exactSecret);
  if (Buffer.byteLength(JSON.stringify(safe)) > 256_000)
    return { truncated: true, reason: 'SIZE_LIMIT' };
  return safe;
}

function dbJson(value: JsonValue, exactSecret?: string) {
  return bounded(value, exactSecret) ?? Prisma.JsonNull;
}

async function closeInterruptedNodes(
  tx: Prisma.TransactionClient,
  runId: string,
  attempt: number,
  now: Date,
  canceling: boolean,
) {
  await tx.llmCall.updateMany({
    where: { runId, status: 'in_flight' },
    data: { status: 'indeterminate', finishedAt: now, errorCode: uncertainCall.code },
  });
  await tx.httpCall.updateMany({
    where: { runId, status: 'in_flight' },
    data: { status: 'indeterminate', finishedAt: now, errorCode: uncertainHttpCall.code },
  });
  const uncertain = await tx.llmCall.findMany({
    where: { runId, status: 'indeterminate' },
    select: { nodeId: true },
  });
  const uncertainHttp = await tx.httpCall.findMany({
    where: { runId, status: 'indeterminate' },
    select: { nodeId: true },
  });
  const uncertainNodes = new Map<string, typeof uncertainCall | typeof uncertainHttpCall>();
  for (const { nodeId } of uncertain) uncertainNodes.set(nodeId, uncertainCall);
  for (const { nodeId } of uncertainHttp) uncertainNodes.set(nodeId, uncertainHttpCall);
  const runningSteps = await tx.agentStep.findMany({
    where: { runId, attempt, status: 'running' },
    orderBy: [{ nodeId: 'asc' }, { stepIndex: 'asc' }],
  });
  const interruptedSteps = [] as Array<{
    type: 'agent.step.failed';
    timestamp: Date;
    nodeRunId?: string;
    payload: {
      attempt: number;
      nodeId: string;
      stepIndex: number;
      stepKind: 'model' | 'tool';
      stepId: string;
      logicalCallId: string;
      toolName?: string;
      code: string;
    };
  }>;
  for (const step of runningSteps) {
    const [llmCall, httpCall] = await Promise.all([
      step.kind === 'model'
        ? tx.llmCall.findUnique({
            where: {
              runId_nodeId_callId: { runId, nodeId: step.nodeId, callId: step.logicalCallId },
            },
            select: { status: true },
          })
        : null,
      step.kind === 'tool'
        ? tx.httpCall.findUnique({
            where: {
              runId_nodeId_callId: { runId, nodeId: step.nodeId, callId: step.logicalCallId },
            },
            select: { status: true },
          })
        : null,
    ]);
    const uncertainCode =
      llmCall?.status === 'indeterminate'
        ? uncertainCall.code
        : httpCall?.status === 'indeterminate'
          ? uncertainHttpCall.code
          : undefined;
    const code = uncertainCode ?? (canceling ? 'EXECUTION_CANCELED' : interruptedNode.code);
    await tx.agentStep.update({
      where: { id: step.id },
      data: {
        status: uncertainCode ? 'indeterminate' : canceling ? 'canceled' : 'failed',
        errorCode: uncertainCode ?? (canceling ? null : interruptedNode.code),
        finishedAt: now,
        durationMs: Math.max(0, now.getTime() - step.startedAt.getTime()),
      },
    });
    interruptedSteps.push({
      type: 'agent.step.failed',
      timestamp: now,
      ...(step.nodeRunId ? { nodeRunId: step.nodeRunId } : {}),
      payload: {
        attempt,
        nodeId: step.nodeId,
        stepIndex: step.stepIndex,
        stepKind: step.kind as 'model' | 'tool',
        stepId: step.id,
        logicalCallId: step.logicalCallId,
        ...(step.toolName ? { toolName: step.toolName } : {}),
        code,
      },
    });
  }
  await appendRunEvents(tx, runId, interruptedSteps);
  const pending = await tx.nodeRun.findMany({
    where: { runId, attempt, status: 'running' },
    select: { id: true, nodeId: true, startedAt: true },
    orderBy: { nodeId: 'asc' },
  });
  for (const node of pending) {
    const uncertain = uncertainNodes.get(node.nodeId);
    const error = uncertain ?? (canceling ? null : interruptedNode);
    await tx.nodeRun.update({
      where: { id: node.id },
      data: {
        status: error ? 'failed' : 'canceled',
        finishedAt: now,
        durationMs: node.startedAt ? Math.max(0, now.getTime() - node.startedAt.getTime()) : null,
        errorCode: error?.code ?? null,
        safeErrorMessage: error?.message ?? null,
      },
    });
  }
  await appendRunEvents(
    tx,
    runId,
    pending.map((node) => ({
      type: canceling && !uncertainNodes.has(node.nodeId) ? 'node.canceled' : 'node.failed',
      timestamp: now,
      nodeRunId: node.id,
      payload: {
        attempt,
        nodeId: node.nodeId,
        ...(uncertainNodes.has(node.nodeId)
          ? { code: uncertainNodes.get(node.nodeId)!.code }
          : canceling
            ? {}
            : { code: interruptedNode.code }),
      },
    })),
  );
  return uncertainNodes.values().next().value ?? null;
}

export async function processRun(
  db: PrismaClient,
  runId: string,
  profile: LlmProfile | null,
  notify: () => void = () => undefined,
  httpClient?: SafeHttpClient,
): Promise<void> {
  const candidate = await db.workflowRun.findUnique({ where: { id: runId } });
  if (!candidate?.nextDispatchAt) return;
  const claim = await db.$transaction(async (tx) => {
    const { row, now } = await lockWorkflowRun(tx, runId);
    if (
      !row?.nextDispatchAt ||
      row.executionAttempt !== candidate.executionAttempt ||
      (row.status !== 'queued' &&
        !(row.status === 'running' && row.leaseExpiresAt && row.leaseExpiresAt <= now))
    ) {
      return null;
    }
    const canceling = row.cancelRequestedAt !== null;
    const uncertainInterruption = await closeInterruptedNodes(
      tx,
      runId,
      row.executionAttempt,
      now,
      canceling,
    );
    if (canceling || row.executionAttempt >= RUN_MAX_ATTEMPTS) {
      const error = uncertainInterruption ?? (canceling ? null : lostLease);
      await appendRunEvents(tx, runId, [
        {
          type: canceling ? 'run.canceled' : 'run.failed',
          timestamp: now,
          payload: { attempt: row.executionAttempt, ...(error ? { code: error.code } : {}) },
        },
      ]);
      await tx.workflowRun.update({
        where: { id: runId },
        data: {
          status: canceling ? 'canceled' : 'failed',
          finishedAt: now,
          leaseExpiresAt: null,
          nextDispatchAt: null,
          errorCode: error?.code ?? null,
          safeErrorMessage: error?.message ?? null,
        },
      });
      return { attempt: row.executionAttempt, exhausted: true };
    }
    const attempt = row.executionAttempt + 1;
    const expires = new Date(now.getTime() + RUN_LEASE_MS);
    await tx.workflowRun.update({
      where: { id: runId },
      data: {
        status: 'running',
        startedAt: candidate.startedAt ?? now,
        executionAttempt: attempt,
        leaseExpiresAt: expires,
        nextDispatchAt: expires,
      },
    });
    await appendRunEvents(tx, runId, [
      { type: 'run.started', timestamp: now, payload: { attempt } },
    ]);
    return { attempt, exhausted: false };
  });
  if (!claim) return;
  notify();
  if (claim.exhausted) return;
  const { attempt } = claim;
  const approvalRows = await db.pendingApproval.findMany({
    where: { runId, status: 'approved', checkpoint: { status: 'approved' } },
    orderBy: { createdAt: 'asc' },
    take: 2,
    select: {
      id: true,
      nodeId: true,
      logicalCallId: true,
      toolCallId: true,
      toolName: true,
      parameters: true,
      checkpoint: { select: { state: true, stateHash: true, snapshotHash: true } },
    },
  });
  if (
    approvalRows.length > 1 ||
    approvalRows.some(
      (approval) =>
        !approvalCheckpointMatches({
          state: approval.checkpoint.state,
          stateHash: approval.checkpoint.stateHash,
          snapshotHash: approval.checkpoint.snapshotHash,
          expectedSnapshotHash: candidate.snapshotHash,
          nodeId: approval.nodeId,
          logicalCallId: approval.logicalCallId,
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          parameters: approval.parameters,
        }),
    )
  )
    throw new Error('Approval checkpoint does not match the immutable run snapshot.');
  const resume = approvalRows[0];
  const executeLlm = createLlmExecution(db, attempt, profile, candidate.workspaceId);
  const executeLlmCall = createLlmCallExecution(db, attempt, profile, candidate.workspaceId);
  const executeHttp = httpClient
    ? createHttpExecution(db, attempt, httpClient, profile?.apiKey)
    : undefined;
  const executeKnowledge = createKnowledgeExecution(
    db,
    candidate.workspaceId,
    attempt,
    process.env,
  );
  const agentStepLedger = createAgentStepLedger(db, attempt, notify, profile?.apiKey);
  const rawToolPolicy = process.env.AGENT_HTTP_GET_APPROVAL_POLICY ?? 'allow';
  if (!['allow', 'require_approval', 'deny'].includes(rawToolPolicy))
    throw new Error('AGENT_HTTP_GET_APPROVAL_POLICY is invalid.');
  const agentTools = createAgentToolRegistry(
    async (request, context, callId) => {
      if (!executeHttp) {
        throw new ExecutionError({
          code: 'HTTP_PROVIDER_NOT_CONFIGURED',
          nodeId: context.nodeId,
          message: 'Worker 未配置 Agent 安全 HTTP 工具。',
        });
      }
      return executeHttp(request, context, callId);
    },
    { httpGetApprovalPolicy: rawToolPolicy as AgentToolApprovalPolicy },
  );
  const requestApproval = createApprovalPersistence(db, attempt, notify, profile?.apiKey);
  const executeAgent = createAgentExecutor(agentTools, executeLlmCall, agentStepLedger, {
    ...(profile?.apiKey ? { exactSecret: profile.apiKey } : {}),
    ...(resume
      ? {
          resume: {
            checkpointId: resume.id,
            nodeId: resume.nodeId,
            logicalCallId: resume.logicalCallId,
            toolCallId: resume.toolCallId,
            state: resume.checkpoint.state,
          },
        }
      : {}),
    requestApproval,
  });
  let modelInfrastructureFailure = false;
  const compiled = compileWorkflow(candidate.definitionSnapshot, {
    enableLlm: true,
    enableAgent: true,
    enableHttp: true,
    enableKnowledge: true,
    ...(executeHttp ? { executeHttp } : {}),
    async executeKnowledge(request, context) {
      try {
        return await executeKnowledge(request, context);
      } catch (error) {
        if (!(error instanceof ExecutionError)) modelInfrastructureFailure = true;
        throw error;
      }
    },
    async executeLlm(request, context, callId) {
      try {
        return await executeLlm(request, context, callId);
      } catch (error) {
        if (!(error instanceof ExecutionError)) modelInfrastructureFailure = true;
        throw error;
      }
    },
    async executeAgent(request, context) {
      try {
        return await executeAgent(request, context);
      } catch (error) {
        if (!(error instanceof ExecutionError) && !(error instanceof ExecutionPaused)) {
          modelInfrastructureFailure = true;
          const record =
            error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
          const rawCode = typeof record.code === 'string' ? record.code : undefined;
          console.error(
            JSON.stringify({
              event: 'worker.agent_executor_failed',
              runId: context.runId,
              nodeId: context.nodeId,
              errorName:
                error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(error.name)
                  ? error.name
                  : 'UnknownError',
              ...(rawCode && /^[A-Z0-9_]{1,100}$/.test(rawCode) ? { code: rawCode } : {}),
            }),
          );
        }
        throw error;
      }
    },
    async executeHttp(request, context, callId) {
      if (!executeHttp) {
        throw new ExecutionError({
          code: 'HTTP_PROVIDER_NOT_CONFIGURED',
          nodeId: context.nodeId,
          message: 'Worker 未配置 HTTP 执行器。',
        });
      }
      try {
        return await executeHttp(request, context, callId);
      } catch (error) {
        if (!(error instanceof ExecutionError)) modelInfrastructureFailure = true;
        throw error;
      }
    },
  });
  const exactSecret = profile?.apiKey;
  const abort = new AbortController();
  const stopWatching = new AbortController();
  const watch = watchCancellation(db, runId, attempt, abort, stopWatching.signal).catch(() => {
    modelInfrastructureFailure = true;
    abort.abort();
  });
  const result = await (async () => {
    try {
      return compiled.ok
        ? await executeWorkflow(compiled.plan, candidate.input, {
            runId,
            snapshotId: runId,
            signal: abort.signal,
            async onNodeEvent(event, node) {
              // Let the infrastructure retry policy handle ledger I/O errors instead of recording a business failure.
              if (modelInfrastructureFailure)
                throw new Error('Model call persistence or lease failure.');
              const persisted = await persistNodeEvent(
                db,
                runId,
                attempt,
                event,
                node,
                exactSecret,
              );
              if (persisted) notify();
              else abort.abort();
            },
          })
        : null;
    } finally {
      stopWatching.abort();
      await watch;
    }
  })();
  if (modelInfrastructureFailure) throw new Error('Run persistence or lease failure.');
  if (result?.status === 'waiting_approval') return;
  const finishedAt = new Date();
  const error = result ? result.error : invalidSnapshot;
  const reply = agentReply(result, exactSecret);
  const hasExecutedAgent = Boolean(
    result?.nodes.some((node) => node.type === AGENT_NODE_TYPE && node.status === 'succeeded'),
  );
  const missingReply = result?.status === 'succeeded' && hasExecutedAgent && reply === null;
  await db.$transaction(async (tx) => {
    const run = await fenceRun(tx, runId, attempt);
    await tx.agentCheckpoint.updateMany({
      where: { runId, status: 'approved' },
      data: { status: 'consumed' },
    });
    const terminal = result?.events.at(-1);
    const status = run.cancelRequestedAt
      ? 'canceled'
      : missingReply
        ? 'failed'
        : (result?.status ?? 'failed');
    const finalError = missingReply
      ? { code: 'AGENT_RESPONSE_MISSING', message: 'Agent 未返回可保存的最终回答。' }
      : error;
    await appendRunEvents(tx, runId, [
      {
        type:
          status === 'canceled'
            ? 'run.canceled'
            : missingReply
              ? 'run.failed'
              : (terminal?.type ?? 'run.failed'),
        timestamp: finishedAt,
        payload: { attempt, ...(finalError ? { code: finalError.code } : {}) },
      },
    ]);
    await tx.workflowRun.update({
      where: { id: runId },
      data: {
        status,
        finishedAt,
        leaseExpiresAt: null,
        nextDispatchAt: null,
        output: result
          ? result.outputs.map(({ nodeId, value }) => ({
              nodeId,
              value: bounded(value, exactSecret),
            }))
          : Prisma.DbNull,
        errorCode: finalError?.code ?? null,
        safeErrorMessage: finalError?.message ?? null,
      },
    });
    await tx.agentMessage.updateMany({
      where: { workflowRunId: runId, role: 'assistant' },
      data: {
        status,
        content: status === 'succeeded' ? reply : null,
        errorCode: finalError?.code ?? null,
      },
    });
  });
  notify();
}

async function watchCancellation(
  db: PrismaClient,
  runId: string,
  attempt: number,
  abort: AbortController,
  stop: AbortSignal,
) {
  while (!stop.aborted) {
    await delay(250, undefined, { signal: stop }).catch((error: unknown) => {
      if (!stop.aborted) throw error;
    });
    if (stop.aborted) return;
    const row = await db.workflowRun.findUnique({
      where: { id: runId },
      select: { cancelRequestedAt: true, status: true, executionAttempt: true },
    });
    if (!row) throw new Error('Worker ownership lost.');
    if (row.status === 'waiting_approval' || row.status === 'canceled' || row.status === 'failed')
      return;
    if (row.status !== 'running' || row.executionAttempt !== attempt)
      throw new Error('Worker ownership lost.');
    if (row.cancelRequestedAt) {
      abort.abort();
      return;
    }
  }
}

async function persistNodeEvent(
  db: PrismaClient,
  runId: string,
  attempt: number,
  event: RunEvent,
  node: NodeExecutionRecord,
  exactSecret?: string,
) {
  const { nodeId, status } = node;
  if (status === 'pending' || status === 'ready')
    throw new Error('Node event has no durable status.');
  const timestamp = new Date(event.timestamp);
  const code =
    event.type === 'node.skipped' &&
    event.payload &&
    typeof event.payload === 'object' &&
    !Array.isArray(event.payload) &&
    typeof event.payload.code === 'string'
      ? event.payload.code
      : node.error?.code;
  return db.$transaction(async (tx) => {
    const run = await fenceRun(tx, runId, attempt);
    if (status === 'running' && run.cancelRequestedAt) return false;
    const canceledWhileStopping = Boolean(
      run.cancelRequestedAt && status === 'skipped' && code === 'RUN_STOPPED',
    );
    const identity = { runId, nodeId, attempt };
    const key = { runId_nodeId_attempt: identity };
    const previous = await tx.nodeRun.findUnique({
      where: key,
      select: { startedAt: true, status: true },
    });
    if (previous && (previous.status !== 'running' || status === 'running')) {
      throw new Error('Duplicate node transition.');
    }
    if (!previous && (status === 'succeeded' || status === 'failed')) {
      throw new Error('Node start is missing.');
    }
    const ended = status !== 'running';
    const startedAt = ended ? (previous?.startedAt ?? null) : timestamp;
    const data = {
      status: canceledWhileStopping ? ('canceled' as const) : status,
      startedAt,
      finishedAt: ended ? timestamp : null,
      durationMs:
        ended && startedAt ? Math.max(0, timestamp.getTime() - startedAt.getTime()) : null,
      input: node.input === undefined ? Prisma.DbNull : dbJson(node.input, exactSecret),
      output:
        node.output === undefined
          ? Prisma.DbNull
          : dbJson(
              {
                ports: { ...node.output.ports },
                ...(node.output.result === undefined ? {} : { result: node.output.result }),
                ...(node.output.metadata === undefined ? {} : { metadata: node.output.metadata }),
              },
              exactSecret,
            ),
      errorCode: node.error?.code ?? null,
      safeErrorMessage: node.error?.message ?? null,
    };
    const row = previous
      ? await tx.nodeRun.update({ where: key, data, select: { id: true } })
      : await tx.nodeRun.create({
          data: { ...identity, nodeType: node.type, ...data },
          select: { id: true },
        });
    await appendRunEvents(tx, runId, [
      {
        type: canceledWhileStopping ? 'node.canceled' : event.type,
        timestamp,
        nodeRunId: row.id,
        payload: { attempt, nodeId, ...(code && !canceledWhileStopping ? { code } : {}) },
      },
    ]);
    return true;
  });
}
