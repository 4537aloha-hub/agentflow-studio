-- CreateEnum
CREATE TYPE "McpToolRiskLevel" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "McpCallStatus" AS ENUM ('pending_approval', 'approved', 'rejected', 'succeeded', 'failed', 'blocked');

-- CreateTable
CREATE TABLE "McpServer" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000),
    "endpointUrl" VARCHAR(500) NOT NULL,
    "authHeaderName" VARCHAR(64) NOT NULL DEFAULT 'Authorization',
    "authSecretEncrypted" TEXT,
    "authSecretMasked" VARCHAR(32),
    "timeoutMs" INTEGER NOT NULL DEFAULT 10000,
    "maxOutputBytes" INTEGER NOT NULL DEFAULT 32768,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMPTZ(6),
    "lastSyncStatus" VARCHAR(24),
    "lastSyncError" VARCHAR(300),
    "createdById" UUID NOT NULL,
    "updatedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "McpServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "McpTool" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "serverId" UUID NOT NULL,
    "toolName" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000),
    "inputSchema" JSONB NOT NULL,
    "riskLevel" "McpToolRiskLevel" NOT NULL DEFAULT 'low',
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastSyncedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "McpTool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "McpToolCallAudit" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "serverId" UUID NOT NULL,
    "toolId" UUID,
    "toolName" VARCHAR(160) NOT NULL,
    "status" "McpCallStatus" NOT NULL,
    "riskLevel" "McpToolRiskLevel" NOT NULL,
    "arguments" JSONB NOT NULL,
    "output" JSONB,
    "errorCode" VARCHAR(100),
    "safeErrorMessage" VARCHAR(500),
    "durationMs" INTEGER,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "requestedById" UUID NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(6),
    "decisionReason" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "McpToolCallAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "McpServer_workspaceId_name_key" ON "McpServer"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "McpServer_workspaceId_updatedAt_idx" ON "McpServer"("workspaceId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "McpTool_serverId_toolName_key" ON "McpTool"("serverId", "toolName");

-- CreateIndex
CREATE INDEX "McpTool_workspaceId_serverId_idx" ON "McpTool"("workspaceId", "serverId");

-- CreateIndex
CREATE INDEX "McpToolCallAudit_workspaceId_createdAt_idx" ON "McpToolCallAudit"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "McpToolCallAudit_workspaceId_status_createdAt_idx" ON "McpToolCallAudit"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "McpToolCallAudit_serverId_createdAt_idx" ON "McpToolCallAudit"("serverId", "createdAt");

-- AddForeignKey
ALTER TABLE "McpServer" ADD CONSTRAINT "McpServer_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpServer" ADD CONSTRAINT "McpServer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpServer" ADD CONSTRAINT "McpServer_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpTool" ADD CONSTRAINT "McpTool_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpTool" ADD CONSTRAINT "McpTool_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "McpServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToolCallAudit" ADD CONSTRAINT "McpToolCallAudit_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToolCallAudit" ADD CONSTRAINT "McpToolCallAudit_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "McpServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToolCallAudit" ADD CONSTRAINT "McpToolCallAudit_toolId_fkey" FOREIGN KEY ("toolId") REFERENCES "McpTool"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToolCallAudit" ADD CONSTRAINT "McpToolCallAudit_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "McpToolCallAudit" ADD CONSTRAINT "McpToolCallAudit_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
