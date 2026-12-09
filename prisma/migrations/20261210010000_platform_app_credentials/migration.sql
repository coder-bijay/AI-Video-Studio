-- CreateTable
CREATE TABLE "PlatformAppCredential" (
    "platform" "SocialPlatform" NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecretEnc" TEXT NOT NULL,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformAppCredential_pkey" PRIMARY KEY ("platform")
);
