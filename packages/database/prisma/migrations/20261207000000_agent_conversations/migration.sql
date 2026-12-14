CREATE TYPE "AgentMessageRole" AS ENUM ('user', 'assistant');
CREATE TYPE "AgentMessageStatus" AS ENUM ('sent', 'queued', 'running', 'waiting_approval', 'succeeded', 'failed', 'canceled');

CREATE TABLE "AgentConversation" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "workflowId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "inputName" VARCHAR(160) NOT NULL,
    "nextSequence" INTEGER NOT NULL DEFAULT 1,
    "lastMessageAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "AgentConversation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentConversation_nextSequence_check" CHECK ("nextSequence" >= 1)
);

CREATE TABLE "AgentMessage" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "workflowRunId" UUID,
    "sequence" INTEGER NOT NULL,
    "role" "AgentMessageRole" NOT NULL,
    "clientMessageId" UUID,
    "content" TEXT,
    "status" "AgentMessageStatus" NOT NULL,
    "errorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "AgentMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentMessage_sequence_check" CHECK ("sequence" >= 1)
);

CREATE INDEX "AgentConversation_workspaceId_lastMessageAt_id_idx" ON "AgentConversation"("workspaceId", "lastMessageAt", "id");
CREATE INDEX "AgentConversation_workflowId_lastMessageAt_idx" ON "AgentConversation"("workflowId", "lastMessageAt");
CREATE UNIQUE INDEX "AgentMessage_conversationId_sequence_key" ON "AgentMessage"("conversationId", "sequence");
CREATE UNIQUE INDEX "AgentMessage_conversationId_clientMessageId_key" ON "AgentMessage"("conversationId", "clientMessageId");
CREATE UNIQUE INDEX "AgentMessage_workflowRunId_role_key" ON "AgentMessage"("workflowRunId", "role");
CREATE INDEX "AgentMessage_conversationId_createdAt_idx" ON "AgentMessage"("conversationId", "createdAt");
CREATE INDEX "AgentMessage_workflowRunId_idx" ON "AgentMessage"("workflowRunId");

ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_applicationId_fkey"
  FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_workflowId_fkey"
  FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentMessage" ADD CONSTRAINT "AgentMessage_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "AgentConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentMessage" ADD CONSTRAINT "AgentMessage_workflowRunId_fkey"
  FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
