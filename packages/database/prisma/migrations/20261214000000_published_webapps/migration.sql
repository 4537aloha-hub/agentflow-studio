-- CreateEnum
CREATE TYPE "PublishedAppAccessMode" AS ENUM ('private', 'public', 'token_only');

-- CreateEnum
CREATE TYPE "PublishedAppUiMode" AS ENUM ('form');

-- CreateTable
CREATE TABLE "PublishedApp" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "workflowId" UUID NOT NULL,
    "workflowVersionId" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000),
    "icon" VARCHAR(32) NOT NULL DEFAULT '🚀',
    "uiMode" "PublishedAppUiMode" NOT NULL DEFAULT 'form',
    "accessMode" "PublishedAppAccessMode" NOT NULL DEFAULT 'private',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "inputConfig" JSONB NOT NULL,
    "rateLimitPerMinute" INTEGER NOT NULL DEFAULT 30,
    "maxInputBytes" INTEGER NOT NULL DEFAULT 32768,
    "createdById" UUID NOT NULL,
    "updatedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "PublishedApp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishedAppToken" (
    "id" UUID NOT NULL,
    "publishedAppId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "tokenPrefix" VARCHAR(24) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdById" UUID NOT NULL,
    "lastUsedAt" TIMESTAMPTZ(6),
    "expiresAt" TIMESTAMPTZ(6),
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishedAppToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishedAppAuditLog" (
    "id" UUID NOT NULL,
    "publishedAppId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "workflowVersionId" UUID,
    "runId" UUID,
    "tokenId" UUID,
    "actorUserId" UUID,
    "accessType" VARCHAR(24) NOT NULL,
    "outcome" VARCHAR(32) NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "errorCode" VARCHAR(100),
    "clientIp" VARCHAR(64),
    "inputBytes" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishedAppAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishedApp_workflowId_key" ON "PublishedApp"("workflowId");

-- CreateIndex
CREATE UNIQUE INDEX "PublishedApp_slug_key" ON "PublishedApp"("slug");

-- CreateIndex
CREATE INDEX "PublishedApp_workspaceId_updatedAt_idx" ON "PublishedApp"("workspaceId", "updatedAt");

-- CreateIndex
CREATE INDEX "PublishedApp_workflowVersionId_idx" ON "PublishedApp"("workflowVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "PublishedAppToken_tokenHash_key" ON "PublishedAppToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PublishedAppToken_publishedAppId_revokedAt_createdAt_idx" ON "PublishedAppToken"("publishedAppId", "revokedAt", "createdAt");

-- CreateIndex
CREATE INDEX "PublishedAppToken_workspaceId_createdAt_idx" ON "PublishedAppToken"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "PublishedAppAuditLog_publishedAppId_createdAt_idx" ON "PublishedAppAuditLog"("publishedAppId", "createdAt");

-- CreateIndex
CREATE INDEX "PublishedAppAuditLog_publishedAppId_runId_idx" ON "PublishedAppAuditLog"("publishedAppId", "runId");

-- CreateIndex
CREATE INDEX "PublishedAppAuditLog_workspaceId_createdAt_idx" ON "PublishedAppAuditLog"("workspaceId", "createdAt");

-- AddForeignKey
ALTER TABLE "PublishedApp" ADD CONSTRAINT "PublishedApp_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedApp" ADD CONSTRAINT "PublishedApp_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedApp" ADD CONSTRAINT "PublishedApp_workflowVersionId_fkey" FOREIGN KEY ("workflowVersionId") REFERENCES "WorkflowVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedApp" ADD CONSTRAINT "PublishedApp_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedApp" ADD CONSTRAINT "PublishedApp_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedAppToken" ADD CONSTRAINT "PublishedAppToken_publishedAppId_fkey" FOREIGN KEY ("publishedAppId") REFERENCES "PublishedApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedAppToken" ADD CONSTRAINT "PublishedAppToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedAppToken" ADD CONSTRAINT "PublishedAppToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedAppAuditLog" ADD CONSTRAINT "PublishedAppAuditLog_publishedAppId_fkey" FOREIGN KEY ("publishedAppId") REFERENCES "PublishedApp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishedAppAuditLog" ADD CONSTRAINT "PublishedAppAuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
