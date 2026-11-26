CREATE TYPE "AgentStatusState" AS ENUM ('ACTIVE', 'REMOVED');

CREATE TABLE "agent_statuses" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "mediaData" BYTEA,
    "mediaType" VARCHAR(32) NOT NULL,
    "caption" VARCHAR(150) NOT NULL DEFAULT '',
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "propertyTapCount" INTEGER NOT NULL DEFAULT 0,
    "contactTapCount" INTEGER NOT NULL DEFAULT 0,
    "state" "AgentStatusState" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "agent_statuses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_statuses_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "agent_statuses_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "property_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "agent_statuses_state_expiresAt_createdAt_idx" ON "agent_statuses"("state", "expiresAt", "createdAt");
CREATE INDEX "agent_statuses_agentId_createdAt_idx" ON "agent_statuses"("agentId", "createdAt");
