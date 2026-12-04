-- AlterTable
ALTER TABLE "PublishJob" ADD COLUMN     "thumbnailAssetId" TEXT,
ADD COLUMN     "thumbnailSetAt" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_thumbnailAssetId_fkey" FOREIGN KEY ("thumbnailAssetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

