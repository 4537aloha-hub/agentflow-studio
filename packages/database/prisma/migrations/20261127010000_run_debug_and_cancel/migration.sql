ALTER TABLE "WorkflowRun"
  ADD COLUMN "layoutSnapshot" JSONB,
  ADD COLUMN "cancelRequestedAt" TIMESTAMPTZ(6);

CREATE FUNCTION protect_run_debug_metadata() RETURNS trigger AS $$
BEGIN
  IF NEW."layoutSnapshot" IS DISTINCT FROM OLD."layoutSnapshot" THEN
    RAISE EXCEPTION 'WorkflowRun layout snapshot is immutable';
  END IF;
  IF OLD."cancelRequestedAt" IS NOT NULL
    AND NEW."cancelRequestedAt" IS DISTINCT FROM OLD."cancelRequestedAt" THEN
    RAISE EXCEPTION 'WorkflowRun cancellation request is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "WorkflowRun_immutable_debug_metadata"
  BEFORE UPDATE ON "WorkflowRun" FOR EACH ROW
  EXECUTE FUNCTION protect_run_debug_metadata();
