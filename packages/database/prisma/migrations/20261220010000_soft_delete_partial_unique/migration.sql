-- Replace full unique indexes on Workflow and KnowledgeBase with PostgreSQL partial unique indexes
-- so soft-deleted rows (deletedAt IS NOT NULL) keep their original names without blocking new active rows.

DROP INDEX IF EXISTS "Workflow_applicationId_name_key";
CREATE UNIQUE INDEX "Workflow_applicationId_name_active_key"
  ON "Workflow"("applicationId", "name")
  WHERE "deletedAt" IS NULL;

DROP INDEX IF EXISTS "KnowledgeBase_workspaceId_name_key";
CREATE UNIQUE INDEX "KnowledgeBase_workspaceId_name_active_key"
  ON "KnowledgeBase"("workspaceId", "name")
  WHERE "deletedAt" IS NULL;
