ALTER TYPE "KnowledgeDocumentStatus" ADD VALUE 'uploading';
ALTER TYPE "KnowledgeDocumentStatus" ADD VALUE 'completed';
ALTER TYPE "KnowledgeDocumentStatus" ADD VALUE 'deleting';

CREATE TYPE "FileRecordStatus" AS ENUM ('uploading', 'stored', 'missing', 'deleting');

ALTER TABLE "KnowledgeBase"
ADD COLUMN "createdById" UUID;

ALTER TABLE "KnowledgeDocument"
ADD COLUMN "workspaceId" UUID,
ADD COLUMN "fileRecordId" UUID,
ADD COLUMN "errorCode" VARCHAR(100);

UPDATE "KnowledgeDocument" AS document
SET "workspaceId" = dataset."workspaceId"
FROM "KnowledgeBase" AS dataset
WHERE dataset."id" = document."knowledgeBaseId";

ALTER TABLE "KnowledgeDocument"
ALTER COLUMN "workspaceId" SET NOT NULL;

CREATE TABLE "FileRecord" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "originalName" VARCHAR(300) NOT NULL,
    "storedKey" VARCHAR(160) NOT NULL,
    "mimeType" VARCHAR(160) NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "storageProvider" VARCHAR(40) NOT NULL DEFAULT 'local',
    "status" "FileRecordStatus" NOT NULL DEFAULT 'uploading',
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "FileRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Dataset_workspaceId_id_key"
ON "KnowledgeBase"("workspaceId", "id");

CREATE UNIQUE INDEX "FileRecord_storedKey_key"
ON "FileRecord"("storedKey");

CREATE UNIQUE INDEX "FileRecord_workspaceId_id_key"
ON "FileRecord"("workspaceId", "id");

CREATE INDEX "FileRecord_workspaceId_createdAt_idx"
ON "FileRecord"("workspaceId", "createdAt");

CREATE UNIQUE INDEX "Document_workspaceId_fileRecordId_key"
ON "KnowledgeDocument"("workspaceId", "fileRecordId");

CREATE INDEX "Document_workspaceId_datasetId_status_createdAt_idx"
ON "KnowledgeDocument"("workspaceId", "knowledgeBaseId", "status", "createdAt");

ALTER TABLE "FileRecord"
ADD CONSTRAINT "FileRecord_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "KnowledgeBase"
ADD CONSTRAINT "Dataset_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "KnowledgeDocument"
ADD CONSTRAINT "Document_workspaceId_datasetId_fkey"
FOREIGN KEY ("workspaceId", "knowledgeBaseId")
REFERENCES "KnowledgeBase"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "KnowledgeDocument"
ADD CONSTRAINT "Document_workspaceId_fileRecordId_fkey"
FOREIGN KEY ("workspaceId", "fileRecordId")
REFERENCES "FileRecord"("workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
