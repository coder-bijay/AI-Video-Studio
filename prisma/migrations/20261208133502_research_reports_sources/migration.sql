-- CreateEnum
CREATE TYPE "ResearchStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SourceStatus" AS ENUM ('OK', 'STALE', 'INACCESSIBLE', 'BLOCKED', 'NO_EVIDENCE');

-- CreateEnum
CREATE TYPE "SourceAuditAction" AS ENUM ('EXCLUDE', 'INCLUDE', 'FLAG', 'UNFLAG');

-- CreateTable
CREATE TABLE "ResearchReport" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "contextSnapshotId" UUID,
    "generationJobId" UUID,
    "status" "ResearchStatus" NOT NULL DEFAULT 'QUEUED',
    "topic" TEXT NOT NULL,
    "riskLevel" "RiskLevel" NOT NULL,
    "plan" JSONB NOT NULL,
    "summary" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ResearchReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Source" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "finalUrl" TEXT,
    "normalizedUrl" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "title" TEXT,
    "publisher" TEXT,
    "author" TEXT,
    "publishedAt" TIMESTAMP(3),
    "modifiedAt" TIMESTAMP(3),
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    "contentHash" TEXT,
    "httpStatus" INTEGER,
    "status" "SourceStatus" NOT NULL,
    "statusReason" TEXT,
    "excerpts" TEXT[],
    "query" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "preferred" BOOLEAN NOT NULL DEFAULT false,
    "duplicates" TEXT[],
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "exclusionReason" TEXT,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flagReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceAuditEvent" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "action" "SourceAuditAction" NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchSnapshot" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "sources" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ResearchReport_ownerId_contentItemId_createdAt_idx" ON "ResearchReport"("ownerId", "contentItemId", "createdAt");

-- CreateIndex
CREATE INDEX "Source_ownerId_reportId_idx" ON "Source"("ownerId", "reportId");

-- CreateIndex
CREATE UNIQUE INDEX "Source_reportId_fingerprint_key" ON "Source"("reportId", "fingerprint");

-- CreateIndex
CREATE INDEX "SourceAuditEvent_sourceId_createdAt_idx" ON "SourceAuditEvent"("sourceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchSnapshot_reportId_version_key" ON "ResearchSnapshot"("reportId", "version");

-- AddForeignKey
ALTER TABLE "ResearchReport" ADD CONSTRAINT "ResearchReport_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchReport" ADD CONSTRAINT "ResearchReport_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchReport" ADD CONSTRAINT "ResearchReport_contextSnapshotId_fkey" FOREIGN KEY ("contextSnapshotId") REFERENCES "ContextSnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Source" ADD CONSTRAINT "Source_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Source" ADD CONSTRAINT "Source_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ResearchReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceAuditEvent" ADD CONSTRAINT "SourceAuditEvent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceAuditEvent" ADD CONSTRAINT "SourceAuditEvent_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchSnapshot" ADD CONSTRAINT "ResearchSnapshot_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchSnapshot" ADD CONSTRAINT "ResearchSnapshot_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ResearchReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
