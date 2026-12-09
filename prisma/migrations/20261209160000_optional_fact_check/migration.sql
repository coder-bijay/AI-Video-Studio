-- Source fact-checking is optional per video and off by default (owner decision 2026-12-07).
-- Existing videos keep the strict path they were made with.
ALTER TABLE "ContentItem" ADD COLUMN "factCheck" BOOLEAN NOT NULL DEFAULT false;
UPDATE "ContentItem" SET "factCheck" = true;
