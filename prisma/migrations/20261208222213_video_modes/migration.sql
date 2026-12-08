-- CreateEnum
CREATE TYPE "VideoMode" AS ENUM ('IDEA', 'BRIEF', 'FOOTAGE', 'KIDS_RHYME', 'EXACT_BRIEF', 'PRODUCT');

-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN     "brief" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "mode" "VideoMode" NOT NULL DEFAULT 'IDEA';
