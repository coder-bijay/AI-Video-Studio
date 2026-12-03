-- CreateTable
CREATE TABLE "WorkspaceSettings" (
    "ownerId" UUID NOT NULL,
    "channelName" TEXT NOT NULL DEFAULT '',
    "channelDescription" TEXT NOT NULL DEFAULT '',
    "defaultLanguage" TEXT NOT NULL DEFAULT 'en',
    "defaultDurationSec" INTEGER NOT NULL DEFAULT 60,
    "defaultVisualStyle" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSettings_pkey" PRIMARY KEY ("ownerId")
);

-- CreateTable
CREATE TABLE "ContentRuleSet" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "activeVersion" INTEGER,
    "latestVersion" INTEGER NOT NULL DEFAULT 1,
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentRuleSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentRuleSetVersion" (
    "id" UUID NOT NULL,
    "ruleSetId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "rules" JSONB NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentRuleSetVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceProfile" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "latestVersion" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceProfileVersion" (
    "id" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "ageMin" INTEGER,
    "ageMax" INTEGER,
    "readingLevel" TEXT NOT NULL DEFAULT '',
    "tone" TEXT NOT NULL DEFAULT '',
    "visualGuidance" TEXT NOT NULL DEFAULT '',
    "safetyNotes" TEXT NOT NULL DEFAULT '',
    "rules" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AudienceProfileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectRuleOverride" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "override" JSONB NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectRuleOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContextSnapshot" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "contentItemId" UUID,
    "purpose" TEXT NOT NULL,
    "platformVersion" TEXT NOT NULL,
    "layers" JSONB NOT NULL,
    "context" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContextSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentRuleSet_ownerId_active_idx" ON "ContentRuleSet"("ownerId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ContentRuleSetVersion_ruleSetId_version_key" ON "ContentRuleSetVersion"("ruleSetId", "version");

-- CreateIndex
CREATE INDEX "AudienceProfile_ownerId_archivedAt_idx" ON "AudienceProfile"("ownerId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AudienceProfileVersion_profileId_version_key" ON "AudienceProfileVersion"("profileId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRuleOverride_projectId_version_key" ON "ProjectRuleOverride"("projectId", "version");

-- CreateIndex
CREATE INDEX "ContextSnapshot_ownerId_projectId_createdAt_idx" ON "ContextSnapshot"("ownerId", "projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ContextSnapshot_hash_idx" ON "ContextSnapshot"("hash");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_audienceProfileId_fkey" FOREIGN KEY ("audienceProfileId") REFERENCES "AudienceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceSettings" ADD CONSTRAINT "WorkspaceSettings_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentRuleSet" ADD CONSTRAINT "ContentRuleSet_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentRuleSetVersion" ADD CONSTRAINT "ContentRuleSetVersion_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "ContentRuleSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceProfile" ADD CONSTRAINT "AudienceProfile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceProfileVersion" ADD CONSTRAINT "AudienceProfileVersion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AudienceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRuleOverride" ADD CONSTRAINT "ProjectRuleOverride_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRuleOverride" ADD CONSTRAINT "ProjectRuleOverride_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContextSnapshot" ADD CONSTRAINT "ContextSnapshot_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContextSnapshot" ADD CONSTRAINT "ContextSnapshot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContextSnapshot" ADD CONSTRAINT "ContextSnapshot_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
