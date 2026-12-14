import type { Prisma, WorkflowRunStatus } from './generated/prisma/client.js';

export async function lockWorkflowRun(
  tx: Prisma.TransactionClient,
  runId: string,
  workspaceId?: string,
) {
  const rows = await tx.$queryRaw<
    Array<{
      executionAttempt: number;
      status: WorkflowRunStatus;
      leaseExpiresAt: Date | null;
      nextDispatchAt: Date | null;
      cancelRequestedAt: Date | null;
    }>
  >`
    SELECT "executionAttempt", "status", "leaseExpiresAt", "nextDispatchAt", "cancelRequestedAt"
    FROM "WorkflowRun" WHERE "id" = ${runId}::uuid
    AND (${workspaceId ?? null}::uuid IS NULL OR "workspaceId" = ${workspaceId ?? null}::uuid)
    FOR UPDATE
  `;
  const times = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
  return { row: rows[0], now: times[0]!.now };
}
