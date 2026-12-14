import { Prisma } from '@agentflow/database/client';
import { redactRunData } from '@agentflow/shared-types';
import type { PrismaClient } from '@agentflow/database';
import type { JsonValue } from '@agentflow/shared-types';
import { ExecutionError } from '@agentflow/workflow-core';
import type { NodeExecutionContext } from '@agentflow/workflow-core';
import { appendRunEvents, fenceRun } from '../run-events.js';

export type AgentStepKind = 'model' | 'tool';
export type AgentStepStatus =
  'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'indeterminate' | 'canceled';

export interface BeginAgentStep {
  readonly nodeId: string;
  readonly stepIndex: number;
  readonly kind: AgentStepKind;
  readonly logicalCallId: string;
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly input: unknown;
}

export interface AgentStepHandle {
  readonly id: string;
  readonly status: AgentStepStatus;
  readonly output?: JsonValue | null;
  readonly attempt: number;
}

function bounded(value: unknown, exactSecret?: string): Prisma.InputJsonValue {
  let serialized: string;
  try {
    const normalized = JSON.stringify(value) ?? 'null';
    serialized = JSON.stringify(redactRunData(JSON.parse(normalized) as JsonValue, exactSecret));
  } catch {
    return { truncated: true, reason: 'SERIALIZATION_FAILED' };
  }
  if (Buffer.byteLength(serialized) > 24_000)
    return { truncated: true, reason: 'SIZE_LIMIT', originalBytes: Buffer.byteLength(serialized) };
  return JSON.parse(serialized) as Prisma.InputJsonValue;
}

function executionError(code: string, nodeId: string) {
  return new ExecutionError({
    code: code as import('@agentflow/workflow-core').ExecutionIssue['code'],
    nodeId,
    message:
      code === 'LLM_CALL_INDETERMINATE'
        ? 'Agent 模型调用结果未知；系统不会自动重新发送该请求。'
        : code === 'HTTP_CALL_INDETERMINATE'
          ? 'Agent HTTP 调用结果未知；系统不会自动重新发送该请求。'
          : 'Agent 执行步骤此前未完成，无法安全重放。',
  });
}

export function createAgentStepLedger(
  db: PrismaClient,
  attempt: number,
  notify: () => void,
  exactSecret?: string,
) {
  return {
    async begin(input: BeginAgentStep, context: NodeExecutionContext): Promise<AgentStepHandle> {
      const { runId, signal } = context;
      if (!/^[A-Za-z0-9._:-]{1,160}$/.test(input.logicalCallId))
        throw new Error('Agent logical call id is invalid.');
      const state = await db.$transaction(async (tx) => {
        const run = await fenceRun(tx, runId, attempt);
        if (run.cancelRequestedAt || signal.aborted)
          throw new ExecutionError({
            code: 'EXECUTION_CANCELED',
            nodeId: input.nodeId,
            message: '运行已取消，Agent 不会启动新步骤。',
          });
        const nodeRun = await tx.nodeRun.findUnique({
          where: {
            runId_nodeId_attempt: { runId, nodeId: input.nodeId, attempt },
          },
          select: { id: true },
        });
        if (!nodeRun) throw new Error('Agent trace requires a persisted NodeRun.');
        const where = {
          runId_nodeId_attempt_stepIndex: {
            runId,
            nodeId: input.nodeId,
            attempt,
            stepIndex: input.stepIndex,
          },
        };
        const previous = await tx.agentStep.findUnique({ where });
        if (previous?.status === 'succeeded') return { handle: previous, started: false };
        if (previous && previous.status !== 'running')
          throw executionError(previous.errorCode ?? 'AGENT_INVALID_RESPONSE', input.nodeId);

        const now = new Date();
        const data = {
          attempt,
          nodeRunId: nodeRun.id,
          startedAt: now,
          input: bounded(input.input, exactSecret),
        };
        const handle = previous
          ? await tx.agentStep.update({ where, data })
          : await tx.agentStep.create({
              data: {
                runId,
                nodeId: input.nodeId,
                stepIndex: input.stepIndex,
                kind: input.kind,
                logicalCallId: input.logicalCallId,
                ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
                ...(input.toolName ? { toolName: input.toolName } : {}),
                ...data,
              },
            });
        await appendRunEvents(tx, runId, [
          {
            type: 'agent.step.started',
            timestamp: now,
            nodeRunId: nodeRun.id,
            payload: {
              attempt,
              nodeId: input.nodeId,
              stepIndex: input.stepIndex,
              stepKind: input.kind,
              stepId: handle.id,
              logicalCallId: input.logicalCallId,
              ...(input.toolName ? { toolName: input.toolName } : {}),
            },
          },
        ]);
        return { handle, started: true };
      });
      if (state.started) notify();
      return {
        id: state.handle.id,
        status: state.handle.status,
        ...(state.handle.output === undefined
          ? {}
          : { output: state.handle.output as JsonValue | null }),
        attempt: state.handle.attempt,
      };
    },

    async finish(
      handle: AgentStepHandle,
      input: BeginAgentStep,
      context: NodeExecutionContext,
      outcome: {
        status: Exclude<AgentStepStatus, 'running'>;
        output?: unknown;
        usage?: unknown;
        errorCode?: string;
      },
    ) {
      if (handle.status === 'succeeded') return;
      const now = new Date();
      await db.$transaction(async (tx) => {
        const run = await fenceRun(tx, context.runId, attempt);
        if (run.cancelRequestedAt && outcome.status === 'succeeded')
          throw new ExecutionError({
            code: 'EXECUTION_CANCELED',
            nodeId: input.nodeId,
            message: '运行已取消，Agent 步骤不会提交成功状态。',
          });
        const current = await tx.agentStep.findUnique({ where: { id: handle.id } });
        if (current?.status === 'succeeded') return;
        if (!current || current.status !== 'running' || current.attempt !== attempt)
          throw new Error('Agent step lease was lost.');
        const status = outcome.status;
        const updated = await tx.agentStep.updateMany({
          where: { id: handle.id, status: 'running', attempt },
          data: {
            status,
            output:
              outcome.output === undefined ? Prisma.DbNull : bounded(outcome.output, exactSecret),
            usage:
              outcome.usage === undefined ? Prisma.DbNull : bounded(outcome.usage, exactSecret),
            errorCode: outcome.errorCode ?? null,
            finishedAt: now,
            durationMs: Math.max(0, now.getTime() - current.startedAt.getTime()),
          },
        });
        if (updated.count !== 1) throw new Error('Agent step terminal write lost.');
        await appendRunEvents(tx, context.runId, [
          {
            type: status === 'succeeded' ? 'agent.step.completed' : 'agent.step.failed',
            timestamp: now,
            ...(current.nodeRunId ? { nodeRunId: current.nodeRunId } : {}),
            payload: {
              attempt,
              nodeId: input.nodeId,
              stepIndex: input.stepIndex,
              stepKind: input.kind,
              stepId: handle.id,
              logicalCallId: input.logicalCallId,
              ...(input.toolName ? { toolName: input.toolName } : {}),
              ...(outcome.errorCode ? { code: outcome.errorCode } : {}),
            },
          },
        ]);
      });
      notify();
    },
  };
}
