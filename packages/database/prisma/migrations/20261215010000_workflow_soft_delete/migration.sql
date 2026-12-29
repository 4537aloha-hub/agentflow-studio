-- Add nullable soft-delete timestamp independently from Workflow.status.
ALTER TABLE "Workflow" ADD COLUMN "deletedAt" TIMESTAMPTZ(6);

CREATE INDEX "Workflow_workspaceId_deletedAt_idx" ON "Workflow"("workspaceId", "deletedAt");
