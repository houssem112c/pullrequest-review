-- CreateTable
CREATE TABLE "GithubUser" (
    "id" INTEGER NOT NULL,
    "login" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "accessibleRepositories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "repositoriesSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GithubUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GithubSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "accessTokenEncrypted" TEXT NOT NULL,
    "refreshTokenEncrypted" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GithubSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GithubSession_tokenHash_key" ON "GithubSession"("tokenHash");

-- CreateIndex
CREATE INDEX "GithubSession_userId_idx" ON "GithubSession"("userId");

-- CreateIndex
CREATE INDEX "GithubSession_expiresAt_idx" ON "GithubSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "GithubSession" ADD CONSTRAINT "GithubSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "GithubUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
