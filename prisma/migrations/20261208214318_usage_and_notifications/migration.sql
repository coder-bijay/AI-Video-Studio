-- CreateEnum
CREATE TYPE "UsageKind" AS ENUM ('LLM', 'VOICE', 'IMAGE', 'MOTION', 'RENDER', 'PUBLISH');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notificationsReadAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "UsageEvent" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "kind" "UsageKind" NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DECIMAL(12,6),
    "estimated" BOOLEAN NOT NULL DEFAULT true,
    "projectId" UUID,
    "contentItemId" UUID,
    "generationJobId" UUID,
    "publishJobId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UsageEvent_ownerId_createdAt_idx" ON "UsageEvent"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "UsageEvent_ownerId_projectId_idx" ON "UsageEvent"("ownerId", "projectId");

-- CreateIndex
CREATE INDEX "UsageEvent_generationJobId_idx" ON "UsageEvent"("generationJobId");

-- AddForeignKey
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
