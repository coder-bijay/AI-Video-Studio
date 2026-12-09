-- CreateEnum
CREATE TYPE "ContentCategory" AS ENUM ('AUTOMOTIVE_PRODUCTS', 'ANIMALS_NATURE', 'CHILDRENS_EDUCATION', 'SCIENCE_TECHNOLOGY', 'HISTORY_CULTURE', 'ENTERTAINMENT_LIFESTYLE', 'FICTION_STORYTELLING', 'OTHER');

-- CreateEnum
CREATE TYPE "ContentType" AS ENUM ('FACTUAL', 'FICTIONAL', 'MIXED', 'OPINION', 'INSTRUCTIONAL');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ContentItemStatus" AS ENUM ('DRAFT', 'CLASSIFYING', 'NEEDS_CLARIFICATION', 'RESEARCHING', 'VERIFYING', 'SCRIPTING', 'PRODUCING', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" "ContentCategory" NOT NULL,
    "audienceProfileId" UUID,
    "defaultLanguage" TEXT NOT NULL DEFAULT 'en',
    "languages" TEXT[] DEFAULT ARRAY['en']::TEXT[],
    "visualStyle" TEXT NOT NULL DEFAULT '',
    "status" "ProjectStatus" NOT NULL DEFAULT 'ACTIVE',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentItem" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "prompt" TEXT NOT NULL DEFAULT '',
    "topic" TEXT,
    "contentType" "ContentType",
    "category" "ContentCategory" NOT NULL,
    "riskLevel" "RiskLevel",
    "languages" TEXT[] DEFAULT ARRAY['en']::TEXT[],
    "status" "ContentItemStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Motorcycle" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "projectId" UUID,
    "make" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "variant" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Motorcycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MotorcycleSpecification" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT '',
    "sourceUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MotorcycleSpecification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentItemMotorcycle" (
    "contentItemId" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentItemMotorcycle_pkey" PRIMARY KEY ("contentItemId","motorcycleId")
);

-- CreateIndex
CREATE INDEX "Project_ownerId_status_updatedAt_idx" ON "Project"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Project_ownerId_category_idx" ON "Project"("ownerId", "category");

-- CreateIndex
CREATE INDEX "ContentItem_ownerId_projectId_updatedAt_idx" ON "ContentItem"("ownerId", "projectId", "updatedAt");

-- CreateIndex
CREATE INDEX "ContentItem_ownerId_status_idx" ON "ContentItem"("ownerId", "status");

-- CreateIndex
CREATE INDEX "Motorcycle_ownerId_projectId_idx" ON "Motorcycle"("ownerId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Motorcycle_ownerId_make_model_year_variant_key" ON "Motorcycle"("ownerId", "make", "model", "year", "variant");

-- CreateIndex
CREATE UNIQUE INDEX "MotorcycleSpecification_motorcycleId_key_key" ON "MotorcycleSpecification"("motorcycleId", "key");

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentItem" ADD CONSTRAINT "ContentItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Motorcycle" ADD CONSTRAINT "Motorcycle_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Motorcycle" ADD CONSTRAINT "Motorcycle_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MotorcycleSpecification" ADD CONSTRAINT "MotorcycleSpecification_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "Motorcycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentItemMotorcycle" ADD CONSTRAINT "ContentItemMotorcycle_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "ContentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentItemMotorcycle" ADD CONSTRAINT "ContentItemMotorcycle_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "Motorcycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
