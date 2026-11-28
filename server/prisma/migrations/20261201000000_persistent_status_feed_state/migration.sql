CREATE TABLE "agent_follows" (
    "viewerId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_follows_pkey" PRIMARY KEY ("viewerId", "agentId"),
    CONSTRAINT "agent_follows_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "agent_follows_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "agent_follows_agentId_createdAt_idx" ON "agent_follows"("agentId", "createdAt");

CREATE TABLE "agent_mutes" (
    "viewerId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_mutes_pkey" PRIMARY KEY ("viewerId", "agentId"),
    CONSTRAINT "agent_mutes_viewerId_fkey" FOREIGN KEY ("viewerId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "agent_mutes_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "agent_mutes_agentId_createdAt_idx" ON "agent_mutes"("agentId", "createdAt");

CREATE TABLE "status_notifications" (
    "id" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "statusId" UUID NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "status_notifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "status_notifications_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "status_notifications_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "agent_statuses"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "status_notifications_recipientId_statusId_key" ON "status_notifications"("recipientId", "statusId");
CREATE INDEX "status_notifications_recipientId_readAt_createdAt_idx" ON "status_notifications"("recipientId", "readAt", "createdAt");
