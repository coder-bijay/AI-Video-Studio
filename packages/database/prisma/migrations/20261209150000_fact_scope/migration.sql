-- Fact check scope per video idea: every fact (ALL, as before) or only the key figures (KEY).
ALTER TABLE "ContentItem" ADD COLUMN "factScope" TEXT NOT NULL DEFAULT 'ALL';
