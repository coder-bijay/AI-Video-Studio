-- CreateEnum
CREATE TYPE "ProductionMode" AS ENUM ('MANUAL', 'AUTO');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JobType" ADD VALUE 'AUTOPILOT';
ALTER TYPE "JobType" ADD VALUE 'PRODUCE';

-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN     "autoError" TEXT,
ADD COLUMN     "autoPost" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoStage" TEXT,
ADD COLUMN     "mode" "ProductionMode" NOT NULL DEFAULT 'MANUAL';

