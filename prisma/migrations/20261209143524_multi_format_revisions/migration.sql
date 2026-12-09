-- AlterTable
ALTER TABLE "Approval" ADD COLUMN     "formatChecksums" JSONB;

-- AlterTable
ALTER TABLE "PublishJob" ADD COLUMN     "format" TEXT;

-- CreateTable
CREATE TABLE "VideoFormat" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "preset" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "outputAssetId" UUID NOT NULL,
    "posterAssetId" UUID,
    "checksum" TEXT NOT NULL,
    "durationSec" DOUBLE PRECISION NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "validation" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoFormat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VideoFormat_ownerId_videoId_idx" ON "VideoFormat"("ownerId", "videoId");

-- CreateIndex
CREATE UNIQUE INDEX "VideoFormat_videoId_preset_key" ON "VideoFormat"("videoId", "preset");

-- AddForeignKey
ALTER TABLE "VideoFormat" ADD CONSTRAINT "VideoFormat_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoFormat" ADD CONSTRAINT "VideoFormat_outputAssetId_fkey" FOREIGN KEY ("outputAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoFormat" ADD CONSTRAINT "VideoFormat_posterAssetId_fkey" FOREIGN KEY ("posterAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
