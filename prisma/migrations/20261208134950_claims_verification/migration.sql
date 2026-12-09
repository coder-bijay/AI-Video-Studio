-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('VERIFIED', 'PARTIALLY_VERIFIED', 'UNVERIFIED', 'CONTRADICTED', 'OUTDATED', 'NEEDS_HUMAN_REVIEW', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "ClaimType" AS ENUM ('FACTUAL', 'CREATIVE');

-- CreateEnum
CREATE TYPE "ClaimOrigin" AS ENUM ('EXTRACTED', 'MANUAL');

-- CreateEnum
CREATE TYPE "EvidenceStance" AS ENUM ('SUPPORTS', 'CONTRADICTS', 'CONTEXT');

-- CreateEnum
CREATE TYPE "ReviewerType" AS ENUM ('SYSTEM', 'HUMAN');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('EVALUATED', 'APPROVE', 'REJECT', 'REMOVE', 'RESTORE', 'EDITED');

-- CreateTable
CREATE TABLE "FactClaim" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "researchSnapshotId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "type" "ClaimType" NOT NULL DEFAULT 'FACTUAL',
    "origin" "ClaimOrigin" NOT NULL DEFAULT 'EXTRACTED',
    "status" "ClaimStatus" NOT NULL,
    "autoStatus" "ClaimStatus" NOT NULL,
    "reasons" TEXT[],
    "riskLevel" "RiskLevel" NOT NULL,
    "timeSensitive" BOOLEAN NOT NULL DEFAULT false,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FactClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimEvidence" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "stance" "EvidenceStance" NOT NULL,
    "excerpt" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClaimEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationReview" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "claimRevision" INTEGER NOT NULL,
    "reviewerType" "ReviewerType" NOT NULL,
    "reviewerId" UUID,
    "decision" "ReviewDecision" NOT NULL,
    "fromStatus" "ClaimStatus",
    "toStatus" "ClaimStatus" NOT NULL,
    "rationale" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "sourceIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationSnapshot" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "researchSnapshotId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "claims" JSONB NOT NULL,
    "claimsHash" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "issues" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerificationSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FactClaim_ownerId_reportId_idx" ON "FactClaim"("ownerId", "reportId");

-- CreateIndex
CREATE INDEX "ClaimEvidence_claimId_idx" ON "ClaimEvidence"("claimId");

-- CreateIndex
CREATE INDEX "VerificationReview_claimId_createdAt_idx" ON "VerificationReview"("claimId", "createdAt");

-- CreateIndex
CREATE INDEX "VerificationSnapshot_ownerId_contentItemId_createdAt_idx" ON "VerificationSnapshot"("ownerId", "contentItemId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationSnapshot_reportId_version_key" ON "VerificationSnapshot"("reportId", "version");

-- AddForeignKey
ALTER TABLE "FactClaim" ADD CONSTRAINT "FactClaim_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactClaim" ADD CONSTRAINT "FactClaim_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ResearchReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimEvidence" ADD CONSTRAINT "ClaimEvidence_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimEvidence" ADD CONSTRAINT "ClaimEvidence_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "FactClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimEvidence" ADD CONSTRAINT "ClaimEvidence_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationReview" ADD CONSTRAINT "VerificationReview_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationReview" ADD CONSTRAINT "VerificationReview_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "FactClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationSnapshot" ADD CONSTRAINT "VerificationSnapshot_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerificationSnapshot" ADD CONSTRAINT "VerificationSnapshot_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ResearchReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
