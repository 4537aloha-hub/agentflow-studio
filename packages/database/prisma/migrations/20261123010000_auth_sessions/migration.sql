-- Password authentication is opt-in for existing seed/imported accounts.
-- Existing users must establish credentials through an explicit future flow.
ALTER TABLE "User"
ADD COLUMN "passwordHash" VARCHAR(255);

CREATE TABLE "AuthRefreshToken" (
    "id" UUID NOT NULL,
    "familyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "familyExpiresAt" TIMESTAMPTZ(6) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthRefreshToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AuthRefreshToken_tokenHash_key"
ON "AuthRefreshToken"("tokenHash");

CREATE INDEX "AuthRefreshToken_familyId_revokedAt_expiresAt_idx"
ON "AuthRefreshToken"("familyId", "revokedAt", "expiresAt");

CREATE INDEX "AuthRefreshToken_userId_createdAt_idx"
ON "AuthRefreshToken"("userId", "createdAt");

ALTER TABLE "AuthRefreshToken"
ADD CONSTRAINT "AuthRefreshToken_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
