-- AlterTable
ALTER TABLE "OAuthState" ADD COLUMN     "projectId" UUID;

-- CreateTable
CREATE TABLE "ProjectSocialAccount" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "socialAccountId" UUID NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectSocialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectSocialAccount_ownerId_socialAccountId_idx" ON "ProjectSocialAccount"("ownerId", "socialAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectSocialAccount_projectId_socialAccountId_key" ON "ProjectSocialAccount"("projectId", "socialAccountId");

-- AddForeignKey
ALTER TABLE "ProjectSocialAccount" ADD CONSTRAINT "ProjectSocialAccount_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectSocialAccount" ADD CONSTRAINT "ProjectSocialAccount_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: before Phase 19 every connected account could post for every project. Keep that for
-- existing data (each account linked to each of its owner's projects); owners narrow it per project.
INSERT INTO "ProjectSocialAccount" ("id", "ownerId", "projectId", "socialAccountId", "isDefault")
SELECT gen_random_uuid(), a."ownerId", p."id", a."id", false
FROM "SocialAccount" a
JOIN "Project" p ON p."ownerId" = a."ownerId"
WHERE a."status" <> 'DISCONNECTED'
ON CONFLICT ("projectId", "socialAccountId") DO NOTHING;
