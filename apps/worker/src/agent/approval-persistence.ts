import { createHash } from 'node:crypto';
import { Prisma } from '@agentflow/database/client';
import type { PrismaClient } from '@agentflow/database';
import type { JsonValue } from '@agentflow/shared-types';
import { redactRunData } from '@agentflow/shared-types';
import type { NodeExecutionContext } from '@agentflow/workflow-core';
import { ExecutionError, ExecutionPaused } from '@agentflow/workflow-core';
import type { AgentApprovalRequest } from './executor.js';
import { appendRunEvents, fenceRun } from '../run-events.js';
import { lockWorkflowRun } from '@agentflow/database';

export const DEFAULT_APPROVAL_TTL_MS = 30 * 60 * 1000;
const MAX_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export function approvalTtlMs(environment: NodeJS.ProcessEnv = process.env): number {
  const configured = environment.APPROVAL_TTL_MS;
  if (configured === undefined || configured === '') return DEFAULT_APPROVAL_TTL_MS;
  const value = Number(configured);
  const minimum = environment.NODE_ENV === 'production' ? 60_000 : 1_000;
  if (!Number.isSafeInteger(value) || value < minimum || value > MAX_APPROVAL_TTL_MS) {
    throw new Error(
      `APPROVAL_TTL_MS must be an integer from ${minimum} through ${MAX_APPROVAL_TTL_MS}.`,
    );
  }
  return value;
}

function bounded(value: unknown, exactSecret?: string): Prisma.InputJsonValue {
  let parsed: JsonValue;
  try {
    parsed = redactRunData(JSON.parse(JSON.stringify(value)) as JsonValue, exactSecret);
  } catch {
    throw new Error('Approval checkpoint cannot be serialized.');
  }
  const encoded = JSON.stringify(parsed);
  if (Buffer.byteLength(encoded) > 128_000)
    throw new ExecutionError({
      code: 'AGENT_CONTEXT_TOO_LARGE',
      ...(typeof parsed === 'object' && parsed && !Array.isArray(parsed) && 'nodeId' in parsed
        ? { nodeId: String(parsed.nodeId) }
        : {}),
      message: '审批恢复状态超过允许大小，工具未执行。',
    });
  return parsed as Prisma.InputJsonValue;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(row[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function approvalCheckpointMatches(input: {
  readonly state: unknown;
  readonly stateHash: string;
  readonly snapshotHash: string;
  readonly expectedSnapshotHash: string;
  readonly nodeId: string;
  readonly logicalCallId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly parameters: unknown;
}): boolean {
  if (input.snapshotHash !== input.expectedSnapshotHash || digest(input.state) !== input.stateHash)
    return false;
  if (!input.state || typeof input.state !== 'object' || Array.isArray(input.state)) return false;
  const state = input.state as Record<string, unknown>;
  const calls = Array.isArray(state.calls) ? state.calls : [];
  const nextToolIndex = state.nextToolIndex;
  const modelCallIndex = state.modelCallIndex;
  if (
    state.version !== 1 ||
    state.nodeId !== input.nodeId ||
    !Number.isInteger(nextToolIndex) ||
    !Number.isInteger(modelCallIndex) ||
    (nextToolIndex as number) < 0 ||
    (nextToolIndex as number) >= calls.length
  )
    return false;
  const call = calls[nextToolIndex as number];
  if (!call || typeof call !== 'object' || Array.isArray(call)) return false;
  const savedCall = call as Record<string, unknown>;
  if (
    savedCall.toolCallId !== input.toolCallId ||
    savedCall.toolName !== input.toolName ||
    input.logicalCallId !== `agent-tool-${String(modelCallIndex)}-${String(nextToolIndex)}` ||
    typeof savedCall.argumentsJson !== 'string'
  )
    return false;
  try {
    return canonical(JSON.parse(savedCall.argumentsJson)) === canonical(input.parameters);
  } catch {
    return false;
  }
}

/** Persists approval, checkpoint, waiting node/run state, and the replay events atomically. */
export function createApprovalPersistence(
  db: PrismaClient,
  attempt: number,
  notify: () => void,
  exactSecret?: string,
) {
  return async (approval: AgentApprovalRequest, context: NodeExecutionContext): Promise<never> => {
    const state = bounded(approval.checkpoint, exactSecret);
    const parameters = bounded(approval.parameters, exactSecret);
    const stateHash = digest(state);
    await db.$transaction(async (tx) => {
      const run = await fenceRun(tx, context.runId, attempt);
      const { now } = await lockWorkflowRun(tx, context.runId);
      const runIdentity = await tx.workflowRun.findUnique({
        where: { id: context.runId },
        select: { workspaceId: true, snapshotHash: true },
      });
      if (!runIdentity) throw new Error('Approval run no longer exists.');
      if (run.cancelRequestedAt || context.signal.aborted)
        throw new ExecutionError({
          code: 'EXECUTION_CANCELED',
          nodeId: approval.nodeId,
          message: '运行已取消，审批工具不会执行。',
        });
      const nodeRun = await tx.nodeRun.findUnique({
        where: {
          runId_nodeId_attempt: {
            runId: context.runId,
            nodeId: approval.nodeId,
            attempt,
          },
        },
      });
      if (!nodeRun || nodeRun.status !== 'running')
        throw new Error('Approval requires a running Agent NodeRun.');

      const existing = await tx.pendingApproval.findUnique({
        where: {
          runId_nodeId_logicalCallId: {
            runId: context.runId,
            nodeId: approval.nodeId,
            logicalCallId: approval.logicalCallId,
          },
        },
      });
      if (existing) {
        if (existing.status !== 'pending' || existing.checkpointId.length === 0)
          throw new Error('An earlier approval decision already exists for this tool call.');
        const oldCheckpoint = await tx.agentCheckpoint.findUnique({
          where: { id: existing.checkpointId },
          select: { stateHash: true, snapshotHash: true, state: true, status: true },
        });
        if (
          !oldCheckpoint ||
          oldCheckpoint.stateHash !== stateHash ||
          oldCheckpoint.snapshotHash !== runIdentity.snapshotHash
        )
          throw new Error('Approval retry does not match its immutable checkpoint.');
        throw new Error('A pending approval already owns this run.');
      }

      const previousCheckpoints = await tx.agentCheckpoint.findMany({
        where: { runId: context.runId, status: 'approved' },
        select: { id: true },
      });
      if (previousCheckpoints.length)
        await tx.agentCheckpoint.updateMany({
          where: { id: { in: previousCheckpoints.map(({ id }) => id) }, status: 'approved' },
          data: { status: 'consumed' },
        });

      const latest = await tx.agentCheckpoint.findFirst({
        where: { runId: context.runId, nodeId: approval.nodeId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const checkpoint = await tx.agentCheckpoint.create({
        data: {
          runId: context.runId,
          nodeId: approval.nodeId,
          version: (latest?.version ?? 0) + 1,
          attempt,
          state,
          stateHash,
          snapshotHash: runIdentity.snapshotHash,
        },
      });
      const step = await tx.agentStep.create({
        data: {
          runId: context.runId,
          nodeRunId: nodeRun.id,
          nodeId: approval.nodeId,
          attempt,
          stepIndex: approval.stepIndex,
          kind: 'tool',
          logicalCallId: approval.logicalCallId,
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          input: parameters,
          status: 'waiting_approval',
          startedAt: now,
        },
      });
      const expiresAt = new Date(now.getTime() + approvalTtlMs());
      const pending = await tx.pendingApproval.create({
        data: {
          workspaceId: runIdentity.workspaceId,
          runId: context.runId,
          nodeRunId: nodeRun.id,
          agentStepId: step.id,
          checkpointId: checkpoint.id,
          nodeId: approval.nodeId,
          attempt,
          stepIndex: approval.stepIndex,
          logicalCallId: approval.logicalCallId,
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          parameters,
          riskCategory: approval.riskCategory,
          expiresAt,
        },
      });
      await tx.nodeRun.update({
        where: { id: nodeRun.id },
        data: {
          status: 'waiting_approval',
          finishedAt: null,
          errorCode: null,
          safeErrorMessage: null,
        },
      });
      await tx.workflowRun.update({
        where: { id: context.runId },
        data: { status: 'waiting_approval', leaseExpiresAt: null, nextDispatchAt: null },
      });
      await appendRunEvents(tx, context.runId, [
        {
          type: 'agent.step.waiting_approval',
          timestamp: now,
          nodeRunId: nodeRun.id,
          payload: {
            attempt,
            nodeId: approval.nodeId,
            stepIndex: approval.stepIndex,
            stepKind: 'tool',
            stepId: step.id,
            logicalCallId: approval.logicalCallId,
            toolName: approval.toolName,
            approvalId: pending.id,
          },
        },
        {
          type: 'approval.required',
          timestamp: now,
          nodeRunId: nodeRun.id,
          payload: {
            attempt,
            nodeId: approval.nodeId,
            stepIndex: approval.stepIndex,
            stepKind: 'tool',
            stepId: step.id,
            logicalCallId: approval.logicalCallId,
            toolName: approval.toolName,
            approvalId: pending.id,
            riskCategory: approval.riskCategory,
            expiresAt: expiresAt.toISOString(),
          },
        },
        {
          type: 'node.waiting_approval',
          timestamp: now,
          nodeRunId: nodeRun.id,
          payload: { attempt, nodeId: approval.nodeId, approvalId: pending.id },
        },
        {
          type: 'run.waiting_approval',
          timestamp: now,
          nodeRunId: nodeRun.id,
          payload: { attempt, nodeId: approval.nodeId, approvalId: pending.id },
        },
      ]);
    });
    notify();
    throw new ExecutionPaused();
  };
}

export async function expirePendingApprovals(db: PrismaClient, notify: (runId: string) => void) {
  const now = new Date();
  const due = await db.pendingApproval.findMany({
    where: { status: 'pending', expiresAt: { lte: now } },
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    take: 32,
    select: { id: true, runId: true },
  });
  for (const item of due) {
    try {
      const expired = await db.$transaction(async (tx) => {
        const { row: run, now: databaseNow } = await lockWorkflowRun(tx, item.runId);
        if (!run || run.status !== 'waiting_approval') return false;
        const approval = await tx.pendingApproval.findUnique({ where: { id: item.id } });
        if (!approval || approval.status !== 'pending' || approval.expiresAt > databaseNow)
          return false;
        const nodeRun = await tx.nodeRun.findUnique({ where: { id: approval.nodeRunId } });
        const step = await tx.agentStep.findUnique({ where: { id: approval.agentStepId } });
        if (
          !nodeRun ||
          nodeRun.status !== 'waiting_approval' ||
          !step ||
          step.status !== 'waiting_approval'
        )
          throw new Error('Expired approval state is inconsistent.');
        await tx.pendingApproval.update({
          where: { id: approval.id },
          data: { status: 'expired', decidedAt: databaseNow },
        });
        await tx.agentCheckpoint.update({
          where: { id: approval.checkpointId },
          data: { status: 'expired' },
        });
        await tx.agentStep.update({
          where: { id: step.id },
          data: {
            status: 'failed',
            errorCode: 'APPROVAL_EXPIRED',
            finishedAt: databaseNow,
            durationMs: Math.max(0, databaseNow.getTime() - step.startedAt.getTime()),
          },
        });
        await tx.nodeRun.update({
          where: { id: nodeRun.id },
          data: {
            status: 'failed',
            errorCode: 'APPROVAL_EXPIRED',
            safeErrorMessage: '人工审批已过期，工具未执行。',
            finishedAt: databaseNow,
            durationMs: nodeRun.startedAt
              ? Math.max(0, databaseNow.getTime() - nodeRun.startedAt.getTime())
              : null,
          },
        });
        await appendRunEvents(tx, item.runId, [
          {
            type: 'approval.expired',
            timestamp: databaseNow,
            nodeRunId: nodeRun.id,
            payload: {
              attempt: approval.attempt,
              nodeId: approval.nodeId,
              approvalId: approval.id,
            },
          },
          {
            type: 'node.failed',
            timestamp: databaseNow,
            nodeRunId: nodeRun.id,
            payload: {
              attempt: approval.attempt,
              nodeId: approval.nodeId,
              code: 'APPROVAL_EXPIRED',
            },
          },
          {
            type: 'run.failed',
            timestamp: databaseNow,
            payload: { attempt: run.executionAttempt, code: 'APPROVAL_EXPIRED' },
          },
        ]);
        await tx.workflowRun.update({
          where: { id: item.runId },
          data: {
            status: 'failed',
            finishedAt: databaseNow,
            leaseExpiresAt: null,
            nextDispatchAt: null,
            errorCode: 'APPROVAL_EXPIRED',
            safeErrorMessage: '人工审批已过期，工具未执行。',
          },
        });
        await tx.agentMessage.updateMany({
          where: { workflowRunId: item.runId, role: 'assistant' },
          data: {
            status: 'failed',
            content: null,
            errorCode: 'APPROVAL_EXPIRED',
          },
        });
        return true;
      });
      if (expired) notify(item.runId);
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'worker.approval_expiry_item_failed',
          approvalId: item.id,
          runId: item.runId,
          errorName:
            error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(error.name)
              ? error.name
              : 'UnknownError',
        }),
      );
    }
  }
}
