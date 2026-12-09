-- CreateEnum
CREATE TYPE "ApprovalDecision" AS ENUM ('APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "Approval" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "decision" "ApprovalDecision" NOT NULL,
    "comment" TEXT NOT NULL,
    "reviewerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "supersededByRevision" INTEGER,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Approval_ownerId_contentItemId_createdAt_idx" ON "Approval"("ownerId", "contentItemId", "createdAt");

-- CreateIndex
CREATE INDEX "Approval_videoId_idx" ON "Approval"("videoId");

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one standing approval per video revision.
CREATE UNIQUE INDEX "Approval_one_active_per_video" ON "Approval"("videoId") WHERE "decision" = 'APPROVED' AND "revokedAt" IS NULL;
