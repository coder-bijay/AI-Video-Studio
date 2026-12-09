-- AlterTable
ALTER TABLE "Video" ADD COLUMN     "thumbnailAssetId" UUID;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_thumbnailAssetId_fkey" FOREIGN KEY ("thumbnailAssetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

