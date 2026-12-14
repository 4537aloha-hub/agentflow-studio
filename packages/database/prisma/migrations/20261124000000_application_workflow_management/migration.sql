ALTER TABLE "Application" ADD COLUMN "nameKey" VARCHAR(160);

UPDATE "Application"
SET "nameKey" = lower(btrim("name"));

ALTER TABLE "Application" ALTER COLUMN "nameKey" SET NOT NULL;
ALTER TABLE "Workflow" ADD COLUMN "description" VARCHAR(2000);
ALTER TABLE "Workflow" ADD COLUMN "draftUpdatedById" UUID;
UPDATE "Workflow" SET "draftUpdatedById" = "createdById";
ALTER TABLE "Workflow" ALTER COLUMN "draftUpdatedById" SET NOT NULL;

CREATE UNIQUE INDEX "Application_workspaceId_nameKey_key"
ON "Application"("workspaceId", "nameKey");

ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_draftUpdatedById_fkey"
FOREIGN KEY ("draftUpdatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
