-- Vertical Shorts cut from whole scenes of a finished video (new table only).
CREATE TABLE "VideoShort" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "fromScene" INTEGER NOT NULL,
    "toScene" INTEGER NOT NULL,
    "startSec" DOUBLE PRECISION NOT NULL,
    "endSec" DOUBLE PRECISION NOT NULL,
    "outputAssetId" UUID,
    "checksum" TEXT,
    "generationJobId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoShort_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "VideoShort_ownerId_videoId_idx" ON "VideoShort"("ownerId", "videoId");
ALTER TABLE "VideoShort" ADD CONSTRAINT "VideoShort_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VideoShort" ADD CONSTRAINT "VideoShort_outputAssetId_fkey" FOREIGN KEY ("outputAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
