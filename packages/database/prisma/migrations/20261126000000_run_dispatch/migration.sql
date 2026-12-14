ALTER TABLE "WorkflowRun"
  ADD COLUMN "executionAttempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "leaseExpiresAt" TIMESTAMPTZ(6),
  ADD COLUMN "nextDispatchAt" TIMESTAMPTZ(6),
  ADD COLUMN "requestHash" CHAR(64);
ALTER TABLE "NodeRun" ADD COLUMN "nodeType" VARCHAR(160);
CREATE INDEX "WorkflowRun_nextDispatchAt_id_idx" ON "WorkflowRun"("nextDispatchAt", "id");

CREATE FUNCTION protect_run_snapshot_and_terminal_state() RETURNS trigger AS $$
BEGIN
  IF ROW(OLD."workspaceId", OLD."workflowId", OLD."workflowVersionId", OLD."createdById",
         OLD."snapshotSchemaVersion", OLD."snapshotRevision", OLD."snapshotHash",
         OLD."definitionSnapshot", OLD."input", OLD."idempotencyKey", OLD."requestHash")
     IS DISTINCT FROM
     ROW(NEW."workspaceId", NEW."workflowId", NEW."workflowVersionId", NEW."createdById",
         NEW."snapshotSchemaVersion", NEW."snapshotRevision", NEW."snapshotHash",
         NEW."definitionSnapshot", NEW."input", NEW."idempotencyKey", NEW."requestHash") THEN
    RAISE EXCEPTION 'WorkflowRun snapshot and request are immutable';
  END IF;
  IF OLD."status" IN ('succeeded', 'failed', 'canceled') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'WorkflowRun terminal state is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkflowRun_immutable_snapshot"
  BEFORE UPDATE ON "WorkflowRun" FOR EACH ROW
  EXECUTE FUNCTION protect_run_snapshot_and_terminal_state();
