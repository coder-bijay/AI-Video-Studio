-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('AUDIO', 'IMAGE', 'VIDEO', 'SUBTITLE');

-- CreateEnum
CREATE TYPE "AssetOrigin" AS ENUM ('GENERATED', 'UPLOADED');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('PENDING_UPLOAD', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "MediaRole" AS ENUM ('VOICE', 'VISUAL', 'SUBTITLES');

-- CreateTable
CREATE TABLE "Asset" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID,
    "contentItemId" UUID,
    "kind" "AssetKind" NOT NULL,
    "origin" "AssetOrigin" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "checksum" TEXT,
    "title" TEXT NOT NULL,
    "filename" TEXT,
    "tags" TEXT[],
    "durationSec" DOUBLE PRECISION,
    "width" INTEGER,
    "height" INTEGER,
    "language" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "prompt" TEXT,
    "voiceId" TEXT,
    "license" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "attribution" TEXT,
    "generationJobId" UUID,
    "generationKey" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaSelection" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "scriptVersionId" UUID NOT NULL,
    "sceneIndex" INTEGER NOT NULL,
    "role" "MediaRole" NOT NULL,
    "assetId" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaSelection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Asset_storageKey_key" ON "Asset"("storageKey");

-- CreateIndex
CREATE INDEX "Asset_ownerId_kind_status_idx" ON "Asset"("ownerId", "kind", "status");

-- CreateIndex
CREATE INDEX "Asset_ownerId_projectId_idx" ON "Asset"("ownerId", "projectId");

-- CreateIndex
CREATE INDEX "Asset_ownerId_generationKey_idx" ON "Asset"("ownerId", "generationKey");

-- CreateIndex
CREATE INDEX "MediaSelection_ownerId_assetId_idx" ON "MediaSelection"("ownerId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaSelection_scriptVersionId_sceneIndex_role_key" ON "MediaSelection"("scriptVersionId", "sceneIndex", "role");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaSelection" ADD CONSTRAINT "MediaSelection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaSelection" ADD CONSTRAINT "MediaSelection_scriptVersionId_fkey" FOREIGN KEY ("scriptVersionId") REFERENCES "ScriptVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaSelection" ADD CONSTRAINT "MediaSelection_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
