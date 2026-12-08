-- CreateEnum
CREATE TYPE "PublishStatus" AS ENUM ('SCHEDULED', 'QUEUED', 'UPLOADING', 'PROCESSING', 'PUBLISHED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "PublishRequest" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "approvalId" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "timezone" TEXT,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishJob" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "contentItemId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "approvalId" UUID NOT NULL,
    "socialAccountId" UUID NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "metadata" JSONB NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "timezone" TEXT,
    "status" "PublishStatus" NOT NULL,
    "marker" TEXT NOT NULL,
    "remoteId" TEXT,
    "remotePostId" TEXT,
    "remoteUrl" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "polls" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "errorKind" TEXT,
    "startedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublishJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishLog" (
    "id" UUID NOT NULL,
    "publishJobId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "level" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "data" JSONB,

    CONSTRAINT "PublishLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishRequest_ownerId_idempotencyKey_key" ON "PublishRequest"("ownerId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PublishJob_marker_key" ON "PublishJob"("marker");

-- CreateIndex
CREATE INDEX "PublishJob_ownerId_status_idx" ON "PublishJob"("ownerId", "status");

-- CreateIndex
CREATE INDEX "PublishJob_ownerId_videoId_idx" ON "PublishJob"("ownerId", "videoId");

-- CreateIndex
CREATE INDEX "PublishJob_ownerId_contentItemId_idx" ON "PublishJob"("ownerId", "contentItemId");

-- CreateIndex
CREATE INDEX "PublishLog_publishJobId_at_idx" ON "PublishLog"("publishJobId", "at");

-- AddForeignKey
ALTER TABLE "PublishRequest" ADD CONSTRAINT "PublishRequest_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PublishRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishLog" ADD CONSTRAINT "PublishLog_publishJobId_fkey" FOREIGN KEY ("publishJobId") REFERENCES "PublishJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live or finished post per video revision and account: a second publish of the same file to the
-- same account is refused unless the earlier one failed or was cancelled (duplicate protection).
CREATE UNIQUE INDEX "PublishJob_one_active_per_account" ON "PublishJob"("videoId", "socialAccountId")
  WHERE "status" NOT IN ('FAILED', 'CANCELLED');
