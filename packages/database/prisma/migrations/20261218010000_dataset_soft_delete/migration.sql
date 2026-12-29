-- Add nullable soft-delete timestamp for knowledge bases without deleting documents or vector data.
ALTER TABLE "KnowledgeBase" ADD COLUMN "deletedAt" TIMESTAMPTZ(6);

CREATE INDEX "KnowledgeBase_workspaceId_deletedAt_idx" ON "KnowledgeBase"("workspaceId", "deletedAt");
