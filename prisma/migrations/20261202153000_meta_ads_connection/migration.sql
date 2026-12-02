-- CreateTable
CREATE TABLE "meta_accounts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fbUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pictureUrl" TEXT,
    "credentials" JSONB NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tokenExpiresAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "connectedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meta_accounts_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "lead_connections" ADD COLUMN     "metaAccountId" TEXT,
ADD COLUMN     "externalPageId" TEXT,
ADD COLUMN     "pageName" TEXT,
ADD COLUMN     "adAccountId" TEXT,
ADD COLUMN     "adAccountName" TEXT,
ADD COLUMN     "syncAllCampaigns" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "campaignIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "lastSyncedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'active',
ADD COLUMN     "statusMessage" TEXT;

-- CreateIndex
CREATE INDEX "meta_accounts_organizationId_idx" ON "meta_accounts"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "meta_accounts_organizationId_fbUserId_key" ON "meta_accounts"("organizationId", "fbUserId");

-- CreateIndex
CREATE INDEX "lead_connections_externalPageId_idx" ON "lead_connections"("externalPageId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_connections_provider_externalPageId_key" ON "lead_connections"("provider", "externalPageId");

-- AddForeignKey
ALTER TABLE "meta_accounts" ADD CONSTRAINT "meta_accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_connections" ADD CONSTRAINT "lead_connections_metaAccountId_fkey" FOREIGN KEY ("metaAccountId") REFERENCES "meta_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
