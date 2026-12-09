-- CreateEnum
CREATE TYPE "ScriptOrigin" AS ENUM ('GENERATED', 'TRANSLATED', 'EDITED');

-- CreateTable
CREATE TABLE "Script" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "language" TEXT NOT NULL,
    "latestVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Script_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScriptVersion" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "scriptId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "origin" "ScriptOrigin" NOT NULL,
    "parentVersionId" UUID,
    "content" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "context" JSONB,
    "contextHash" TEXT,
    "contextSnapshotId" UUID,
    "researchSnapshotId" UUID,
    "verificationSnapshotId" UUID,
    "claimIds" TEXT[],
    "issues" JSONB NOT NULL DEFAULT '[]',
    "traceable" BOOLEAN NOT NULL DEFAULT true,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT[],
    "durationSec" DOUBLE PRECISION NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScriptVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Script_ownerId_contentItemId_idx" ON "Script"("ownerId", "contentItemId");

-- CreateIndex
CREATE UNIQUE INDEX "Script_contentItemId_language_key" ON "Script"("contentItemId", "language");

-- CreateIndex
CREATE INDEX "ScriptVersion_ownerId_scriptId_idx" ON "ScriptVersion"("ownerId", "scriptId");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptVersion_scriptId_version_key" ON "ScriptVersion"("scriptId", "version");

-- AddForeignKey
ALTER TABLE "Script" ADD CONSTRAINT "Script_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Script" ADD CONSTRAINT "Script_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptVersion" ADD CONSTRAINT "ScriptVersion_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptVersion" ADD CONSTRAINT "ScriptVersion_scriptId_fkey" FOREIGN KEY ("scriptId") REFERENCES "Script"("id") ON DELETE CASCADE ON UPDATE CASCADE;
