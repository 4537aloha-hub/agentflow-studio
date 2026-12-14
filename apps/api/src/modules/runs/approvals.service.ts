import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@agentflow/database/client';
import { lockWorkflowRun } from '@agentflow/database';
import { EVENT_PROTOCOL_VERSION } from '@agentflow/event-protocol';
import type { RunEventType } from '@agentflow/event-protocol';
import { isSensitiveCredentialName, redactRunData } from '@agentflow/shared-types';
import type { JsonValue } from '@agentflow/shared-types';
import { PrismaService } from '../../database/prisma.service.js';
import { RunProducer } from './run-producer.js';
import type { ApprovalListDto, RejectApprovalDto } from './approvals.dto.js';

const approvalSelect = {
  id: true,
  workspaceId: true,
  runId: true,
  nodeRunId: true,
  agentStepId: true,
  checkpointId: true,
  nodeId: true,
  attempt: true,
  stepIndex: true,
  logicalCallId: true,
  toolCallId: true,
  toolName: true,
  parameters: true,
  riskCategory: true,
  status: true,
  expiresAt: true,
  decidedById: true,
  decidedAt: true,
  decisionReason: true,
  createdAt: true,
  run: { select: { workflowId: true, workflow: { select: { name: true } } } },
  decidedBy: { select: { id: true, displayName: true } },
} as const;

type ApprovalRow = Prisma.PendingApprovalGetPayload<{ select: typeof approvalSelect }>;

function safeParameters(value: Prisma.JsonValue): JsonValue {
  const safe = redactRunData(value as JsonValue, process.env.LLM_API_KEY);
  if (!safe || typeof safe !== 'object' || Array.isArray(safe)) return safe;
  const result = { ...safe };
  if (typeof result.url === 'string') {
    try {
      const url = new URL(result.url);
      url.username = '';
      url.password = '';
      for (const key of [...url.searchParams.keys()]) {
        if (isSensitiveCredentialName(key)) url.searchParams.set(key, '[redacted]');
      }
      result.url = url.toString();
    } catch {
      result.url = '[redacted invalid URL]';
    }
  }
  return result;
}

function toResponse(row: ApprovalRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    runId: row.runId,
    workflowId: row.run.workflowId,
    workflowName: row.run.workflow.name,
    nodeRunId: row.nodeRunId,
    agentStepId: row.agentStepId,
    checkpointId: row.checkpointId,
    nodeId: row.nodeId,
    attempt: row.attempt,
    stepIndex: row.stepIndex,
    logicalCallId: row.logicalCallId,
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    parameters: safeParameters(row.parameters),
    riskCategory: row.riskCategory,
    status: row.status,
    expiresAt: row.expiresAt,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    decisionReason: row.decisionReason,
    createdAt: row.createdAt,
  };
}

type ApprovalEvent = {
  type: RunEventType;
  timestamp: Date;
  nodeRunId?: string;
  payload: Prisma.InputJsonObject;
};

async function appendEvents(
  tx: Prisma.TransactionClient,
  runId: string,
  events: readonly ApprovalEvent[],
) {
  if (!events.length) return;
  const run = await tx.workflowRun.update({
    where: { id: runId },
    data: { nextEventSeq: { increment: events.length } },
    select: { nextEventSeq: true },
  });
  await tx.runEvent.createMany({
    data: events.map((event, index) => ({
      runId,
      seq: run.nextEventSeq - events.length + index,
      protocolVersion: EVENT_PROTOCOL_VERSION,
      type: event.type,
      timestamp: event.timestamp,
      ...(event.nodeRunId ? { nodeRunId: event.nodeRunId } : {}),
      payload: event.payload,
    })),
  });
}

@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(RunProducer) private readonly producer: RunProducer,
  ) {}

  async list(workspaceId: string, query: ApprovalListDto) {
    const where = {
      workspaceId,
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.runId ? { runId: query.runId } : {}),
    };
    const [rows, total] = await this.database.client.$transaction([
      this.database.client.pendingApproval.findMany({
        where,
        select: approvalSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.client.pendingApproval.count({ where }),
    ]);
    return { items: rows.map(toResponse), total, page: query.page, pageSize: query.pageSize };
  }

  async detail(workspaceId: string, approvalId: string) {
    const row = await this.database.client.pendingApproval.findFirst({
      where: { id: approvalId, workspaceId },
      select: approvalSelect,
    });
    if (!row)
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: '审批记录不存在。' });
    return toResponse(row);
  }

  async approve(workspaceId: string, approvalId: string, userId: string) {
    return this.decide(workspaceId, approvalId, userId, 'approved');
  }

  async reject(workspaceId: string, approvalId: string, userId: string, dto: RejectApprovalDto) {
    return this.decide(workspaceId, approvalId, userId, 'rejected', dto.reason);
  }

  private async decide(
    workspaceId: string,
    approvalId: string,
    userId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ) {
    const client = this.database.client;
    const identity = await client.pendingApproval.findFirst({
      where: { id: approvalId, workspaceId },
      select: { id: true, runId: true },
    });
    if (!identity)
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: '审批记录不存在。' });
    const outcome = await client.$transaction(async (tx) => {
      const { row: run, now } = await lockWorkflowRun(tx, identity.runId, workspaceId);
      if (!run)
        throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: '审批记录不存在。' });
      const runSnapshot = await tx.workflowRun.findUnique({
        where: { id: identity.runId },
        select: { snapshotHash: true },
      });
      const approval = await tx.pendingApproval.findUnique({ where: { id: approvalId } });
      if (!approval || approval.workspaceId !== workspaceId)
        throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: '审批记录不存在。' });
      if (approval.status === decision)
        return { changed: false, expired: false, runId: identity.runId };
      if (approval.status !== 'pending')
        throw new ConflictException({
          code: 'APPROVAL_ALREADY_DECIDED',
          message: '该审批已由其他决定完成。',
        });
      if (run.status !== 'waiting_approval' || run.cancelRequestedAt)
        throw new ConflictException({
          code: 'APPROVAL_RUN_NOT_WAITING',
          message: '关联运行已不处于等待审批状态。',
        });
      const nodeRun = await tx.nodeRun.findUnique({ where: { id: approval.nodeRunId } });
      const step = await tx.agentStep.findUnique({ where: { id: approval.agentStepId } });
      const checkpoint = await tx.agentCheckpoint.findUnique({
        where: { id: approval.checkpointId },
      });
      if (
        !nodeRun ||
        nodeRun.status !== 'waiting_approval' ||
        !step ||
        step.status !== 'waiting_approval' ||
        !checkpoint ||
        checkpoint.status !== 'pending' ||
        !runSnapshot ||
        checkpoint.snapshotHash !== runSnapshot.snapshotHash
      )
        throw new ConflictException({
          code: 'APPROVAL_CHECKPOINT_INVALID',
          message: '审批恢复状态已失效，工具未执行。',
        });
      if (approval.expiresAt <= now) {
        await this.finishWaitingRun(
          tx,
          { id: identity.runId, executionAttempt: run.executionAttempt },
          approval,
          nodeRun,
          step,
          now,
          'expired',
          userId,
        );
        return { changed: true, expired: true, runId: identity.runId };
      }
      if (decision === 'approved') {
        const existingHttpCall = await tx.httpCall.findUnique({
          where: {
            runId_nodeId_callId: {
              runId: approval.runId,
              nodeId: approval.nodeId,
              callId: approval.logicalCallId,
            },
          },
          select: { status: true },
        });
        if (existingHttpCall)
          throw new ConflictException({
            code: 'APPROVAL_TOOL_ALREADY_RESERVED',
            message: '该工具调用已进入执行账本，不能再次批准。',
          });
        await tx.pendingApproval.update({
          where: { id: approval.id },
          data: { status: 'approved', decidedById: userId, decidedAt: now },
        });
        await tx.agentCheckpoint.update({
          where: { id: checkpoint.id },
          data: { status: 'approved' },
        });
        await tx.workflowRun.update({
          where: { id: identity.runId },
          data: {
            status: 'queued',
            finishedAt: null,
            leaseExpiresAt: null,
            nextDispatchAt: now,
            errorCode: null,
            safeErrorMessage: null,
          },
        });
        await appendEvents(tx, identity.runId, [
          {
            type: 'approval.approved',
            timestamp: now,
            nodeRunId: nodeRun.id,
            payload: {
              attempt: approval.attempt,
              nodeId: approval.nodeId,
              approvalId: approval.id,
              toolName: approval.toolName,
            },
          },
          {
            type: 'run.resumed',
            timestamp: now,
            nodeRunId: nodeRun.id,
            payload: {
              attempt: approval.attempt,
              nodeId: approval.nodeId,
              approvalId: approval.id,
            },
          },
        ]);
        return { changed: true, expired: false, runId: identity.runId };
      }
      await this.finishWaitingRun(
        tx,
        { id: identity.runId, executionAttempt: run.executionAttempt },
        approval,
        nodeRun,
        step,
        now,
        'rejected',
        userId,
        reason,
      );
      return { changed: true, expired: false, runId: identity.runId };
    });
    if (outcome.changed) {
      this.producer.notify(outcome.runId);
      if (!outcome.expired && decision === 'approved') await this.producer.enqueue(outcome.runId);
    }
    if (outcome.expired)
      throw new ConflictException({
        code: 'APPROVAL_EXPIRED',
        message: '审批已过期，工具未执行。',
      });
    return this.detail(workspaceId, approvalId);
  }

  private async finishWaitingRun(
    tx: Prisma.TransactionClient,
    run: { id: string; executionAttempt: number },
    approval: {
      id: string;
      nodeRunId: string;
      agentStepId: string;
      checkpointId: string;
      attempt: number;
      nodeId: string;
      toolName: string;
    },
    nodeRun: { id: string; startedAt: Date | null },
    step: { id: string; startedAt: Date },
    now: Date,
    status: 'rejected' | 'expired',
    userId?: string,
    reason?: string,
  ) {
    const code = status === 'rejected' ? 'APPROVAL_REJECTED' : 'APPROVAL_EXPIRED';
    const safeReason = reason
      ? String(redactRunData(reason as JsonValue, process.env.LLM_API_KEY))
      : null;
    await tx.pendingApproval.update({
      where: { id: approval.id },
      data: {
        status,
        ...(userId ? { decidedById: userId } : {}),
        decidedAt: now,
        decisionReason: safeReason,
      },
    });
    await tx.agentCheckpoint.update({
      where: { id: approval.checkpointId },
      data: { status },
    });
    await tx.agentStep.update({
      where: { id: step.id },
      data: {
        status: 'failed',
        errorCode: code,
        finishedAt: now,
        durationMs: Math.max(0, now.getTime() - step.startedAt.getTime()),
      },
    });
    await tx.nodeRun.update({
      where: { id: nodeRun.id },
      data: {
        status: 'failed',
        errorCode: code,
        safeErrorMessage:
          status === 'rejected' ? '人工审批已拒绝该工具调用。' : '人工审批已过期，工具未执行。',
        finishedAt: now,
        durationMs: nodeRun.startedAt
          ? Math.max(0, now.getTime() - nodeRun.startedAt.getTime())
          : null,
      },
    });
    await appendEvents(tx, run.id, [
      {
        type: `approval.${status}` as RunEventType,
        timestamp: now,
        nodeRunId: nodeRun.id,
        payload: {
          attempt: approval.attempt,
          nodeId: approval.nodeId,
          approvalId: approval.id,
          toolName: approval.toolName,
          ...(safeReason ? { reason: safeReason } : {}),
        },
      },
      {
        type: 'agent.step.failed',
        timestamp: now,
        nodeRunId: nodeRun.id,
        payload: {
          attempt: approval.attempt,
          nodeId: approval.nodeId,
          stepKind: 'tool',
          stepId: step.id,
          code,
          toolName: approval.toolName,
        },
      },
      {
        type: 'node.failed',
        timestamp: now,
        nodeRunId: nodeRun.id,
        payload: { attempt: approval.attempt, nodeId: approval.nodeId, code },
      },
      {
        type: 'run.failed',
        timestamp: now,
        payload: { attempt: run.executionAttempt, code },
      },
    ]);
    await tx.workflowRun.update({
      where: { id: run.id },
      data: {
        status: 'failed',
        finishedAt: now,
        leaseExpiresAt: null,
        nextDispatchAt: null,
        errorCode: code,
        safeErrorMessage:
          status === 'rejected' ? '人工审批已拒绝该工具调用。' : '人工审批已过期，工具未执行。',
      },
    });
  }
}
