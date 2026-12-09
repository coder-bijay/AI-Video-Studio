-- Extra formats of a revision, approved together with the main file.
ALTER TABLE "ContentItem" ADD COLUMN "extraFormats" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Approval" ADD COLUMN "formatChecksums" JSONB;
ALTER TABLE "PublishJob" ADD COLUMN "format" TEXT;

CREATE TABLE "VideoFormat" (
    "id" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "preset" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "durationSec" DOUBLE PRECISION NOT NULL,
    "validation" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VideoFormat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VideoFormat_videoId_preset_key" ON "VideoFormat"("videoId", "preset");
ALTER TABLE "VideoFormat" ADD CONSTRAINT "VideoFormat_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;
