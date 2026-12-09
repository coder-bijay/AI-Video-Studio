-- CreateEnum
CREATE TYPE "RenderMode" AS ENUM ('TEMPLATE', 'AI_ANIMATION', 'HYBRID');

-- CreateEnum
CREATE TYPE "SceneMode" AS ENUM ('TEMPLATE', 'AI_ANIMATION');

-- CreateEnum
CREATE TYPE "VideoStatus" AS ENUM ('QUEUED', 'RENDERING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "Video" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "scriptVersionId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "mode" "RenderMode" NOT NULL,
    "status" "VideoStatus" NOT NULL DEFAULT 'QUEUED',
    "settings" JSONB NOT NULL,
    "outputAssetId" UUID,
    "posterAssetId" UUID,
    "subtitleAssetId" UUID,
    "checksum" TEXT,
    "durationSec" DOUBLE PRECISION,
    "sizeBytes" INTEGER,
    "validation" JSONB,
    "error" TEXT,
    "generationJobId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Video_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoScene" (
    "id" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "mode" "SceneMode" NOT NULL,
    "kind" TEXT NOT NULL,
    "transition" TEXT NOT NULL,
    "onScreenText" TEXT NOT NULL,
    "narration" TEXT NOT NULL,
    "motionPrompt" TEXT NOT NULL,
    "plannedSec" DOUBLE PRECISION NOT NULL,
    "startSec" DOUBLE PRECISION,
    "durationSec" DOUBLE PRECISION,
    "visualAssetId" UUID NOT NULL,
    "voiceAssetId" UUID,
    "clipAssetId" UUID,

    CONSTRAINT "VideoScene_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Video_ownerId_contentItemId_idx" ON "Video"("ownerId", "contentItemId");

-- CreateIndex
CREATE UNIQUE INDEX "Video_contentItemId_revision_key" ON "Video"("contentItemId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "VideoScene_videoId_index_key" ON "VideoScene"("videoId", "index");

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_scriptVersionId_fkey" FOREIGN KEY ("scriptVersionId") REFERENCES "ScriptVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_outputAssetId_fkey" FOREIGN KEY ("outputAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_posterAssetId_fkey" FOREIGN KEY ("posterAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_subtitleAssetId_fkey" FOREIGN KEY ("subtitleAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoScene" ADD CONSTRAINT "VideoScene_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoScene" ADD CONSTRAINT "VideoScene_visualAssetId_fkey" FOREIGN KEY ("visualAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoScene" ADD CONSTRAINT "VideoScene_voiceAssetId_fkey" FOREIGN KEY ("voiceAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
