CREATE TYPE "ApprovalStatus" AS ENUM ('pending', 'approved', 'rejected', 'expired', 'canceled');
CREATE TYPE "CheckpointStatus" AS ENUM ('pending', 'approved', 'rejected', 'expired', 'canceled', 'consumed');

ALTER TYPE "AgentStepStatus" ADD VALUE 'waiting_approval';

CREATE TABLE "AgentCheckpoint" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "nodeId" VARCHAR(160) NOT NULL,
    "version" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL,
    "state" JSONB NOT NULL,
    "stateHash" CHAR(64) NOT NULL,
    "snapshotHash" CHAR(64) NOT NULL,
    "status" "CheckpointStatus" NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentCheckpoint_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentCheckpoint_runId_nodeId_version_key" UNIQUE ("runId", "nodeId", "version"),
    CONSTRAINT "AgentCheckpoint_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AgentCheckpoint_runId_status_idx" ON "AgentCheckpoint"("runId", "status");

CREATE TABLE "PendingApproval" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "nodeRunId" UUID NOT NULL,
    "agentStepId" UUID NOT NULL,
    "checkpointId" UUID NOT NULL,
    "nodeId" VARCHAR(160) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "logicalCallId" VARCHAR(160) NOT NULL,
    "toolCallId" VARCHAR(160) NOT NULL,
    "toolName" VARCHAR(160) NOT NULL,
    "parameters" JSONB NOT NULL,
    "riskCategory" VARCHAR(40) NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(6),
    "decisionReason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingApproval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PendingApproval_runId_nodeId_logicalCallId_key" UNIQUE ("runId", "nodeId", "logicalCallId"),
    CONSTRAINT "PendingApproval_checkpointId_key" UNIQUE ("checkpointId"),
    CONSTRAINT "PendingApproval_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_nodeRunId_fkey" FOREIGN KEY ("nodeRunId") REFERENCES "NodeRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_agentStepId_fkey" FOREIGN KEY ("agentStepId") REFERENCES "AgentStep"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_checkpointId_fkey" FOREIGN KEY ("checkpointId") REFERENCES "AgentCheckpoint"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PendingApproval_decision_check" CHECK (
      ("status" = 'pending' AND "decidedById" IS NULL AND "decidedAt" IS NULL) OR
      ("status" <> 'pending' AND "decidedAt" IS NOT NULL)
    )
);
CREATE INDEX "PendingApproval_workspaceId_status_createdAt_idx" ON "PendingApproval"("workspaceId", "status", "createdAt");
CREATE INDEX "PendingApproval_status_expiresAt_idx" ON "PendingApproval"("status", "expiresAt");

ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_waiting_approval_check" CHECK (
  ("status" = 'waiting_approval' AND "leaseExpiresAt" IS NULL AND "nextDispatchAt" IS NULL)
  OR "status" <> 'waiting_approval'
);

ALTER TABLE "AgentStep" DROP CONSTRAINT "AgentStep_state_check";
ALTER TABLE "AgentStep" ADD CONSTRAINT "AgentStep_state_check" CHECK (
  ("status" IN ('running', 'waiting_approval') AND "finishedAt" IS NULL AND "errorCode" IS NULL) OR
  ("status" = 'succeeded' AND "finishedAt" IS NOT NULL AND "errorCode" IS NULL) OR
  ("status" IN ('failed', 'indeterminate') AND "finishedAt" IS NOT NULL AND "errorCode" IS NOT NULL) OR
  ("status" = 'canceled' AND "finishedAt" IS NOT NULL)
);
DROP TRIGGER "AgentStep_transition" ON "AgentStep";
DROP FUNCTION protect_agent_step_transition();
CREATE FUNCTION protect_agent_step_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Agent step history is immutable'; END IF;
  IF ROW(OLD."id", OLD."runId", OLD."nodeId", OLD."attempt", OLD."stepIndex", OLD."kind", OLD."logicalCallId",
         OLD."toolCallId", OLD."toolName", OLD."createdAt")
     IS DISTINCT FROM
     ROW(NEW."id", NEW."runId", NEW."nodeId", NEW."attempt", NEW."stepIndex", NEW."kind", NEW."logicalCallId",
         NEW."toolCallId", NEW."toolName", NEW."createdAt")
     OR NEW."nodeRunId" IS DISTINCT FROM OLD."nodeRunId" THEN
    RAISE EXCEPTION 'Agent step identity is immutable';
  END IF;
  IF OLD."status" = 'running' AND NEW."status" NOT IN ('waiting_approval', 'succeeded', 'failed', 'indeterminate', 'canceled') THEN
    RAISE EXCEPTION 'Invalid Agent step transition';
  ELSIF OLD."status" = 'waiting_approval' AND NEW."status" NOT IN ('failed', 'canceled') THEN
    RAISE EXCEPTION 'Invalid pending approval step transition';
  ELSIF OLD."status" NOT IN ('running', 'waiting_approval') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Agent step terminal state is immutable';
  ELSIF OLD."status" <> 'running' AND ROW(OLD."input", OLD."output", OLD."usage") IS DISTINCT FROM ROW(NEW."input", NEW."output", NEW."usage") THEN
    RAISE EXCEPTION 'Agent step data is immutable after start';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AgentStep_transition" BEFORE UPDATE OR DELETE ON "AgentStep"
FOR EACH ROW EXECUTE FUNCTION protect_agent_step_transition();

CREATE FUNCTION protect_checkpoint_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Agent checkpoint history is immutable'; END IF;
  IF ROW(OLD."id", OLD."runId", OLD."nodeId", OLD."version", OLD."attempt", OLD."state", OLD."stateHash", OLD."snapshotHash", OLD."createdAt")
     IS DISTINCT FROM
     ROW(NEW."id", NEW."runId", NEW."nodeId", NEW."version", NEW."attempt", NEW."state", NEW."stateHash", NEW."snapshotHash", NEW."createdAt") THEN
    RAISE EXCEPTION 'Agent checkpoint payload is immutable';
  END IF;
  IF NOT ((OLD."status" = 'pending' AND NEW."status" IN ('approved', 'rejected', 'expired', 'canceled')) OR
          (OLD."status" = 'approved' AND NEW."status" = 'consumed')) THEN
    RAISE EXCEPTION 'Invalid Agent checkpoint transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AgentCheckpoint_transition" BEFORE UPDATE OR DELETE ON "AgentCheckpoint"
FOR EACH ROW EXECUTE FUNCTION protect_checkpoint_transition();

CREATE FUNCTION protect_pending_approval_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Approval history is immutable'; END IF;
  IF ROW(OLD."id", OLD."workspaceId", OLD."runId", OLD."nodeRunId", OLD."agentStepId", OLD."checkpointId", OLD."nodeId",
         OLD."attempt", OLD."stepIndex", OLD."logicalCallId", OLD."toolCallId", OLD."toolName", OLD."parameters", OLD."riskCategory",
         OLD."expiresAt", OLD."createdAt")
     IS DISTINCT FROM
     ROW(NEW."id", NEW."workspaceId", NEW."runId", NEW."nodeRunId", NEW."agentStepId", NEW."checkpointId", NEW."nodeId",
         NEW."attempt", NEW."stepIndex", NEW."logicalCallId", NEW."toolCallId", NEW."toolName", NEW."parameters", NEW."riskCategory",
         NEW."expiresAt", NEW."createdAt") THEN
    RAISE EXCEPTION 'Approval request is immutable';
  END IF;
  IF OLD."status" <> 'pending' OR NEW."status" NOT IN ('approved', 'rejected', 'expired', 'canceled') OR NEW."decidedAt" IS NULL THEN
    RAISE EXCEPTION 'Invalid approval decision transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PendingApproval_transition" BEFORE UPDATE OR DELETE ON "PendingApproval"
FOR EACH ROW EXECUTE FUNCTION protect_pending_approval_transition();

ALTER TABLE "RunEvent"
  DROP CONSTRAINT "RunEvent_type_check",
  ADD CONSTRAINT "RunEvent_type_check" CHECK ("type" IN (
    'run.queued', 'run.started', 'run.cancel_requested', 'run.waiting_approval', 'run.resumed',
    'node.started', 'node.delta', 'node.completed', 'node.failed', 'node.skipped', 'node.canceled', 'node.waiting_approval',
    'approval.required', 'approval.approved', 'approval.rejected', 'approval.expired', 'approval.canceled',
    'run.completed', 'run.failed', 'run.canceled',
    'agent.step.started', 'agent.step.completed', 'agent.step.failed', 'agent.step.waiting_approval'
  ));
