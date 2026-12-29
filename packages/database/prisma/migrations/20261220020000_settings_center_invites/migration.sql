-- AlterTable
ALTER TABLE "User"
  ADD COLUMN "bio" VARCHAR(200),
  ADD COLUMN "avatarUrl" TEXT,
  ADD COLUMN "avatarColor" VARCHAR(32);

-- AlterTable
ALTER TABLE "Workspace"
  ADD COLUMN "description" VARCHAR(500),
  ADD COLUMN "deletedAt" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX "Workspace_deletedAt_idx" ON "Workspace"("deletedAt");

-- CreateTable
CREATE TABLE "WorkspaceInvite" (
  "id" UUID NOT NULL,
  "workspaceId" UUID NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "tokenPreview" VARCHAR(16) NOT NULL,
  "role" "WorkspaceMemberRole" NOT NULL DEFAULT 'viewer',
  "createdById" UUID NOT NULL,
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "acceptedAt" TIMESTAMPTZ(6),
  "revokedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WorkspaceInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceInvite_tokenHash_key" ON "WorkspaceInvite"("tokenHash");
CREATE INDEX "WorkspaceInvite_workspaceId_createdAt_idx" ON "WorkspaceInvite"("workspaceId", "createdAt");
CREATE INDEX "WorkspaceInvite_expiresAt_idx" ON "WorkspaceInvite"("expiresAt");

-- AddForeignKey
ALTER TABLE "WorkspaceInvite" ADD CONSTRAINT "WorkspaceInvite_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkspaceInvite" ADD CONSTRAINT "WorkspaceInvite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
