CREATE TYPE "LlmCallStatus" AS ENUM ('in_flight', 'succeeded', 'failed', 'indeterminate');

CREATE TABLE "LlmCall" (
    "runId" UUID NOT NULL,
    "nodeId" VARCHAR(160) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "model" VARCHAR(160) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "status" "LlmCallStatus" NOT NULL DEFAULT 'in_flight',
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),
    "response" JSONB,
    "errorCode" VARCHAR(100),
    CONSTRAINT "LlmCall_pkey" PRIMARY KEY ("runId", "nodeId"),
    CONSTRAINT "LlmCall_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LlmCall_state_check" CHECK (
      ("status" = 'in_flight' AND "finishedAt" IS NULL AND "response" IS NULL AND "errorCode" IS NULL) OR
      ("status" = 'succeeded' AND "finishedAt" IS NOT NULL AND "response" IS NOT NULL AND "errorCode" IS NULL) OR
      ("status" IN ('failed', 'indeterminate') AND "finishedAt" IS NOT NULL AND "response" IS NULL AND "errorCode" IS NOT NULL)
    )
);
CREATE INDEX "LlmCall_runId_status_idx" ON "LlmCall"("runId", "status");

CREATE FUNCTION protect_llm_call_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'LLM call history is immutable'; END IF;
  IF OLD."status" <> 'in_flight' OR NEW."status" = 'in_flight'
     OR ROW(OLD."runId", OLD."nodeId", OLD."attempt", OLD."provider", OLD."model",
            OLD."requestHash", OLD."startedAt")
        IS DISTINCT FROM
        ROW(NEW."runId", NEW."nodeId", NEW."attempt", NEW."provider", NEW."model",
            NEW."requestHash", NEW."startedAt") THEN
    RAISE EXCEPTION 'Invalid LLM call transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LlmCall_transition" BEFORE UPDATE OR DELETE ON "LlmCall"
FOR EACH ROW EXECUTE FUNCTION protect_llm_call_transition();
