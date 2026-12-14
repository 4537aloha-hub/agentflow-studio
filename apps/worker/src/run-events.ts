import type { Prisma } from '@agentflow/database/client';
import { lockWorkflowRun } from '@agentflow/database';
import { EVENT_PROTOCOL_VERSION } from '@agentflow/event-protocol';
import type { RunEventType } from '@agentflow/event-protocol';

export async function fenceRun(tx: Prisma.TransactionClient, runId: string, attempt: number) {
  const { row, now } = await lockWorkflowRun(tx, runId);
  if (
    row?.status !== 'running' ||
    row.executionAttempt !== attempt ||
    !row.leaseExpiresAt ||
    row.leaseExpiresAt <= now
  ) {
    throw new Error('Worker lease lost.');
  }
  return row;
}

type PendingEvent = {
  type: RunEventType;
  timestamp: Date;
  nodeRunId?: string;
  payload: {
    attempt: number;
    nodeId?: string;
    code?: string;
    stepIndex?: number;
    stepKind?: 'model' | 'tool';
    stepId?: string;
    logicalCallId?: string;
    toolName?: string;
    approvalId?: string;
    riskCategory?: string;
    expiresAt?: string;
    reason?: string;
  };
};

// All callers acquire the WorkflowRun row lock before changing node or event state.
export async function appendRunEvents(
  tx: Prisma.TransactionClient,
  runId: string,
  events: readonly PendingEvent[],
) {
  if (!events.length) return;
  const row = await tx.workflowRun.update({
    where: { id: runId },
    data: { nextEventSeq: { increment: events.length } },
    select: { nextEventSeq: true },
  });
  await tx.runEvent.createMany({
    data: events.map((event, index) => ({
      ...event,
      runId,
      seq: row.nextEventSeq - events.length + index,
      protocolVersion: EVENT_PROTOCOL_VERSION,
    })),
  });
}
