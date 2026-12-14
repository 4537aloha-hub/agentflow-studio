-- CreateEnum
CREATE TYPE "ModelProviderType" AS ENUM ('mock', 'openai_compatible');

-- CreateTable
CREATE TABLE "ModelProfile" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "profileKey" VARCHAR(80) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "provider" "ModelProviderType" NOT NULL,
    "model" VARCHAR(160) NOT NULL,
    "baseUrl" VARCHAR(500),
    "apiKeyEncrypted" TEXT,
    "apiKeyMasked" VARCHAR(32),
    "temperatureMode" VARCHAR(16) NOT NULL DEFAULT 'send',
    "tokenParameter" VARCHAR(32) NOT NULL DEFAULT 'max_completion_tokens',
    "timeoutMs" INTEGER NOT NULL DEFAULT 15000,
    "toolCallingSupported" BOOLEAN NOT NULL DEFAULT false,
    "inputPricePerMillionUsd" DOUBLE PRECISION,
    "outputPricePerMillionUsd" DOUBLE PRECISION,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastTestedAt" TIMESTAMPTZ(6),
    "lastTestStatus" VARCHAR(24),
    "lastTestMessage" VARCHAR(300),
    "createdById" UUID NOT NULL,
    "updatedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ModelProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModelProfile_workspaceId_profileKey_key" ON "ModelProfile"("workspaceId", "profileKey");

-- CreateIndex
CREATE INDEX "ModelProfile_workspaceId_isDefault_updatedAt_idx" ON "ModelProfile"("workspaceId", "isDefault", "updatedAt");

-- AddForeignKey
ALTER TABLE "ModelProfile" ADD CONSTRAINT "ModelProfile_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelProfile" ADD CONSTRAINT "ModelProfile_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelProfile" ADD CONSTRAINT "ModelProfile_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
