CREATE TYPE "HttpCallStatus" AS ENUM ('in_flight', 'succeeded', 'failed', 'indeterminate');

CREATE TABLE "HttpCall" (
    "runId" UUID NOT NULL,
    "nodeId" VARCHAR(160) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "targetOrigin" VARCHAR(512) NOT NULL,
    "status" "HttpCallStatus" NOT NULL DEFAULT 'in_flight',
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),
    "statusCode" INTEGER,
    "response" JSONB,
    "errorCode" VARCHAR(100),
    CONSTRAINT "HttpCall_pkey" PRIMARY KEY ("runId", "nodeId"),
    CONSTRAINT "HttpCall_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "HttpCall_state_check" CHECK (
      ("status" = 'in_flight' AND "finishedAt" IS NULL AND "statusCode" IS NULL AND "response" IS NULL AND "errorCode" IS NULL) OR
      ("status" = 'succeeded' AND "finishedAt" IS NOT NULL AND "statusCode" IS NOT NULL AND "response" IS NOT NULL AND "errorCode" IS NULL) OR
      ("status" IN ('failed', 'indeterminate') AND "finishedAt" IS NOT NULL AND "statusCode" IS NULL AND "response" IS NULL AND "errorCode" IS NOT NULL)
    )
);
CREATE INDEX "HttpCall_runId_status_idx" ON "HttpCall"("runId", "status");

CREATE FUNCTION protect_http_call_transition() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'HTTP call history is immutable'; END IF;
  IF OLD."status" <> 'in_flight' OR NEW."status" = 'in_flight'
     OR ROW(OLD."runId", OLD."nodeId", OLD."attempt", OLD."requestHash", OLD."method",
            OLD."targetOrigin", OLD."startedAt")
        IS DISTINCT FROM
        ROW(NEW."runId", NEW."nodeId", NEW."attempt", NEW."requestHash", NEW."method",
            NEW."targetOrigin", NEW."startedAt") THEN
    RAISE EXCEPTION 'Invalid HTTP call transition';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "HttpCall_transition" BEFORE UPDATE OR DELETE ON "HttpCall"
FOR EACH ROW EXECUTE FUNCTION protect_http_call_transition();
