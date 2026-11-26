CREATE TYPE "VerificationStep" AS ENUM ('CONTACT', 'IDENTITY', 'BUSINESS');
CREATE TYPE "VerificationSubmissionStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');

CREATE TABLE "agent_verifications" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "step" "VerificationStep" NOT NULL,
    "status" "VerificationSubmissionStatus" NOT NULL DEFAULT 'DRAFT',
    "details" JSONB NOT NULL,
    "idDigest" VARCHAR(64),
    "reason" VARCHAR(500),
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "agent_verifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_verifications_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "agent_verification_documents" (
    "id" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "fileName" VARCHAR(240) NOT NULL,
    "mediaType" VARCHAR(64) NOT NULL,
    "mediaData" BYTEA NOT NULL,
    "encryptionIv" BYTEA NOT NULL,
    "encryptionTag" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_verification_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_verification_documents_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "agent_verifications"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "agent_verifications_agentId_step_key" ON "agent_verifications"("agentId", "step");
CREATE INDEX "agent_verifications_status_createdAt_idx" ON "agent_verifications"("status", "createdAt");
CREATE INDEX "agent_verifications_step_idDigest_idx" ON "agent_verifications"("step", "idDigest");
CREATE INDEX "agent_verification_documents_submissionId_idx" ON "agent_verification_documents"("submissionId");
