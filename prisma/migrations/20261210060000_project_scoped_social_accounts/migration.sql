-- Social accounts belong to one project. Until now an account belonged to its owner and was shared
-- with projects through "ProjectSocialAccount". Each project now connects, and publishes to, only
-- its own accounts.

-- DropIndex: the same channel may now be connected once per project.
DROP INDEX "SocialAccount_ownerId_platform_remoteId_key";

-- AlterTable
ALTER TABLE "SocialAccount" ADD COLUMN "projectId" UUID,
ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;

-- 1. Each account moves to the first project that used it: one where it was pre-selected, else
--    the one that added it first.
UPDATE "SocialAccount" a
SET "projectId" = l."projectId", "isDefault" = l."isDefault"
FROM (
  SELECT DISTINCT ON ("socialAccountId") "socialAccountId", "projectId", "isDefault"
  FROM "ProjectSocialAccount"
  ORDER BY "socialAccountId", "isDefault" DESC, "createdAt" ASC, "id" ASC
) l
WHERE l."socialAccountId" = a."id";

-- 2. Every other project that used the account gets its own copy of the connection, with the same
--    tokens, so nothing that posted before stops posting.
CREATE TABLE "_social_copy" ("oldId" UUID, "newId" UUID, "projectId" UUID, "isDefault" BOOLEAN);

INSERT INTO "_social_copy" ("oldId", "newId", "projectId", "isDefault")
SELECT l."socialAccountId", gen_random_uuid(), l."projectId", l."isDefault"
FROM "ProjectSocialAccount" l
JOIN "SocialAccount" a ON a."id" = l."socialAccountId"
WHERE l."projectId" <> a."projectId";

INSERT INTO "SocialAccount" (
  "id", "ownerId", "projectId", "platform", "remoteId", "displayName", "handle", "accountType",
  "avatarUrl", "accessTokenEnc", "refreshTokenEnc", "tokenExpiresAt", "refreshExpiresAt", "scopes",
  "isDefault", "status", "lastError", "lastCheckedAt", "connectedAt", "disconnectedAt", "createdAt",
  "updatedAt"
)
SELECT
  c."newId", a."ownerId", c."projectId", a."platform", a."remoteId", a."displayName", a."handle",
  a."accountType", a."avatarUrl", a."accessTokenEnc", a."refreshTokenEnc", a."tokenExpiresAt",
  a."refreshExpiresAt", a."scopes", c."isDefault", a."status", a."lastError", a."lastCheckedAt",
  a."connectedAt", a."disconnectedAt", a."createdAt", CURRENT_TIMESTAMP
FROM "_social_copy" c
JOIN "SocialAccount" a ON a."id" = c."oldId";

-- 3. Posts follow their video's project: a post made from a project now points at that project's copy.
UPDATE "PublishJob" j
SET "socialAccountId" = c."newId"
FROM "_social_copy" c, "ContentItem" ci
WHERE j."socialAccountId" = c."oldId"
  AND ci."id" = j."contentItemId"
  AND ci."projectId" = c."projectId";

-- 4. Accounts no project used could not publish. Those with past posts stay, for history, in the
--    project of their first post, disconnected with their tokens removed. The rest are removed.
UPDATE "SocialAccount" a
SET "projectId" = p."projectId",
    "status" = 'DISCONNECTED',
    "accessTokenEnc" = NULL,
    "refreshTokenEnc" = NULL,
    "tokenExpiresAt" = NULL,
    "refreshExpiresAt" = NULL,
    "disconnectedAt" = COALESCE(a."disconnectedAt", CURRENT_TIMESTAMP)
FROM (
  SELECT DISTINCT ON (j."socialAccountId") j."socialAccountId", ci."projectId"
  FROM "PublishJob" j
  JOIN "ContentItem" ci ON ci."id" = j."contentItemId"
  ORDER BY j."socialAccountId", j."createdAt" ASC
) p
WHERE p."socialAccountId" = a."id" AND a."projectId" IS NULL;

DELETE FROM "SocialAccount" WHERE "projectId" IS NULL;

DROP TABLE "_social_copy";

-- AlterTable
ALTER TABLE "SocialAccount" ALTER COLUMN "projectId" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_projectId_platform_remoteId_key" ON "SocialAccount"("projectId", "platform", "remoteId");

-- CreateIndex
CREATE INDEX "SocialAccount_projectId_status_idx" ON "SocialAccount"("projectId", "status");

-- AddForeignKey
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- OAuth attempts always start from a project now. Unfinished ones from before (10-minute lifetime) are dropped.
DELETE FROM "OAuthState" WHERE "projectId" IS NULL;
ALTER TABLE "OAuthState" ALTER COLUMN "projectId" SET NOT NULL;

-- DropTable
DROP TABLE "ProjectSocialAccount";
