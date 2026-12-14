CREATE TYPE "DocumentIndexStatus" AS ENUM (
    'queued',
    'parsing',
    'chunking',
    'embedding',
    'indexing',
    'completed',
    'failed'
);

CREATE UNIQUE INDEX "Document_workspaceId_datasetId_id_key"
ON "KnowledgeDocument"("workspaceId", "knowledgeBaseId", "id");

CREATE TABLE "DocumentIndexVersion" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "datasetId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "DocumentIndexStatus" NOT NULL DEFAULT 'queued',
    "provider" VARCHAR(32) NOT NULL,
    "model" VARCHAR(160) NOT NULL,
    "dimension" INTEGER NOT NULL,
    "embeddingVersion" VARCHAR(80) NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "chunkOverlap" INTEGER NOT NULL,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "extractedCharacters" INTEGER NOT NULL DEFAULT 0,
    "pageCount" INTEGER,
    "sourceChecksum" CHAR(64) NOT NULL,
    "errorStage" VARCHAR(40),
    "errorCode" VARCHAR(100),
    "errorMessage" VARCHAR(1000),
    "nextDispatchAt" TIMESTAMPTZ(6),
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "leaseToken" UUID,
    "startedAt" TIMESTAMPTZ(6),
    "finishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentIndexVersion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentIndexVersion_version_check" CHECK ("version" > 0),
    CONSTRAINT "DocumentIndexVersion_dimension_check" CHECK ("dimension" = 384),
    CONSTRAINT "DocumentIndexVersion_chunkSize_check" CHECK ("chunkSize" BETWEEN 64 AND 4000),
    CONSTRAINT "DocumentIndexVersion_chunkOverlap_check" CHECK ("chunkOverlap" >= 0 AND "chunkOverlap" < "chunkSize"),
    CONSTRAINT "DocumentIndexVersion_chunkCount_check" CHECK ("chunkCount" >= 0 AND "chunkCount" <= 5000),
    CONSTRAINT "DocumentIndexVersion_extractedCharacters_check" CHECK ("extractedCharacters" >= 0 AND "extractedCharacters" <= 5000000),
    CONSTRAINT "DocumentIndexVersion_pageCount_check" CHECK ("pageCount" IS NULL OR "pageCount" BETWEEN 1 AND 2000),
    CONSTRAINT "DocumentIndexVersion_document_fkey"
      FOREIGN KEY ("workspaceId", "datasetId", "documentId")
      REFERENCES "KnowledgeDocument"("workspaceId", "knowledgeBaseId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentIndexVersion_documentId_version_key"
ON "DocumentIndexVersion"("documentId", "version");

CREATE UNIQUE INDEX "DocumentIndexVersion_scope_id_key"
ON "DocumentIndexVersion"("workspaceId", "datasetId", "documentId", "id");

CREATE INDEX "DocumentIndexVersion_workspaceId_datasetId_documentId_version_idx"
ON "DocumentIndexVersion"("workspaceId", "datasetId", "documentId", "version");

CREATE INDEX "DocumentIndexVersion_status_nextDispatchAt_idx"
ON "DocumentIndexVersion"("status", "nextDispatchAt");

CREATE INDEX "DocumentIndexVersion_status_leaseExpiresAt_idx"
ON "DocumentIndexVersion"("status", "leaseExpiresAt");

CREATE TABLE "DocumentChunk" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "datasetId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "indexVersionId" UUID NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "charCount" INTEGER NOT NULL,
    "pageNumber" INTEGER,
    "sourceStart" INTEGER NOT NULL,
    "sourceEnd" INTEGER NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "embedding" vector(384) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentChunk_index_check" CHECK ("chunkIndex" >= 0),
    CONSTRAINT "DocumentChunk_charCount_check" CHECK ("charCount" > 0 AND "charCount" <= 4000),
    CONSTRAINT "DocumentChunk_source_check" CHECK ("sourceStart" >= 0 AND "sourceEnd" > "sourceStart"),
    CONSTRAINT "DocumentChunk_page_check" CHECK ("pageNumber" IS NULL OR "pageNumber" > 0),
    CONSTRAINT "DocumentChunk_indexVersion_fkey"
      FOREIGN KEY ("workspaceId", "datasetId", "documentId", "indexVersionId")
      REFERENCES "DocumentIndexVersion"("workspaceId", "datasetId", "documentId", "id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentChunk_indexVersionId_chunkIndex_key"
ON "DocumentChunk"("indexVersionId", "chunkIndex");

CREATE INDEX "DocumentChunk_workspaceId_datasetId_documentId_indexVersionId_idx"
ON "DocumentChunk"("workspaceId", "datasetId", "documentId", "indexVersionId");

CREATE INDEX "DocumentChunk_embedding_cosine_hnsw_idx"
ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops)
WITH (m = 16, ef_construction = 64);
