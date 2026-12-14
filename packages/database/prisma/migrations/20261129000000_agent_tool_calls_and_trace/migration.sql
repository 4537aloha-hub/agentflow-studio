ALTER TABLE "LlmCall" ADD COLUMN "callId" VARCHAR(160) NOT NULL DEFAULT 'main';
ALTER TABLE "LlmCall" DROP CONSTRAINT "LlmCall_pkey";
ALTER TABLE "LlmCall" ADD CONSTRAINT "LlmCall_pkey" PRIMARY KEY ("runId", "nodeId", "callId");
DROP TRIGGER "LlmCall_transition" ON "LlmCall";
DROP FUNCTION protect_llm_call_transition();
CREATE FUNCTION protect_llm_call_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'LLM call history is immutable'; END IF;
  IF OLD."status" <> 'in_flight' OR NEW."status" = 'in_flight'
     OR ROW(OLD."runId", OLD."nodeId", OLD."callId", OLD."attempt", OLD."provider", OLD."model",
            OLD."requestHash", OLD."startedAt")
        IS DISTINCT FROM
        ROW(NEW."runId", NEW."nodeId", NEW."callId", NEW."attempt", NEW."provider", NEW."model",
            NEW."requestHash", NEW."startedAt") THEN
    RAISE EXCEPTION 'Invalid LLM call transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "LlmCall_transition" BEFORE UPDATE OR DELETE ON "LlmCall"
FOR EACH ROW EXECUTE FUNCTION protect_llm_call_transition();

ALTER TABLE "HttpCall" ADD COLUMN "callId" VARCHAR(160) NOT NULL DEFAULT 'main';
ALTER TABLE "HttpCall" DROP CONSTRAINT "HttpCall_pkey";
ALTER TABLE "HttpCall" ADD CONSTRAINT "HttpCall_pkey" PRIMARY KEY ("runId", "nodeId", "callId");
DROP TRIGGER "HttpCall_transition" ON "HttpCall";
DROP FUNCTION protect_http_call_transition();
CREATE FUNCTION protect_http_call_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'HTTP call history is immutable'; END IF;
  IF OLD."status" <> 'in_flight' OR NEW."status" = 'in_flight'
     OR ROW(OLD."runId", OLD."nodeId", OLD."callId", OLD."attempt", OLD."requestHash", OLD."method",
            OLD."targetOrigin", OLD."startedAt")
        IS DISTINCT FROM
        ROW(NEW."runId", NEW."nodeId", NEW."callId", NEW."attempt", NEW."requestHash", NEW."method",
            NEW."targetOrigin", NEW."startedAt") THEN
    RAISE EXCEPTION 'Invalid HTTP call transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "HttpCall_transition" BEFORE UPDATE OR DELETE ON "HttpCall"
FOR EACH ROW EXECUTE FUNCTION protect_http_call_transition();

CREATE TYPE "AgentStepStatus" AS ENUM ('running', 'succeeded', 'failed', 'indeterminate', 'canceled');
CREATE TABLE "AgentStep" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "nodeRunId" UUID,
    "nodeId" VARCHAR(160) NOT NULL,
    "stepIndex" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "logicalCallId" VARCHAR(160) NOT NULL,
    "status" "AgentStepStatus" NOT NULL DEFAULT 'running',
    "toolCallId" VARCHAR(160),
    "toolName" VARCHAR(160),
    "input" JSONB,
    "output" JSONB,
    "usage" JSONB,
    "errorCode" VARCHAR(100),
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentStep_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentStep_runId_nodeId_attempt_stepIndex_key" UNIQUE ("runId", "nodeId", "attempt", "stepIndex"),
    CONSTRAINT "AgentStep_runId_nodeId_attempt_logicalCallId_key" UNIQUE ("runId", "nodeId", "attempt", "logicalCallId"),
    CONSTRAINT "AgentStep_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AgentStep_nodeRunId_fkey" FOREIGN KEY ("nodeRunId") REFERENCES "NodeRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AgentStep_kind_check" CHECK ("kind" IN ('model', 'tool')),
    CONSTRAINT "AgentStep_state_check" CHECK (
      ("status" = 'running' AND "finishedAt" IS NULL AND "errorCode" IS NULL) OR
      ("status" = 'succeeded' AND "finishedAt" IS NOT NULL AND "errorCode" IS NULL) OR
      ("status" IN ('failed', 'indeterminate') AND "finishedAt" IS NOT NULL AND "errorCode" IS NOT NULL) OR
      ("status" = 'canceled' AND "finishedAt" IS NOT NULL)
    )
);
CREATE INDEX "AgentStep_runId_nodeId_attempt_stepIndex_idx" ON "AgentStep"("runId", "nodeId", "attempt", "stepIndex");

CREATE FUNCTION protect_agent_step_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Agent step history is immutable'; END IF;
  IF OLD."status" <> 'running'
    OR ROW(OLD."id", OLD."runId", OLD."nodeId", OLD."attempt", OLD."stepIndex", OLD."kind", OLD."logicalCallId",
            OLD."toolCallId", OLD."toolName", OLD."createdAt")
        IS DISTINCT FROM
        ROW(NEW."id", NEW."runId", NEW."nodeId", NEW."attempt", NEW."stepIndex", NEW."kind", NEW."logicalCallId",
            NEW."toolCallId", NEW."toolName", NEW."createdAt")
     OR NEW."nodeRunId" IS DISTINCT FROM OLD."nodeRunId"
     OR (NEW."status" = 'running') THEN
    RAISE EXCEPTION 'Invalid Agent step transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AgentStep_transition" BEFORE UPDATE OR DELETE ON "AgentStep"
FOR EACH ROW EXECUTE FUNCTION protect_agent_step_transition();
