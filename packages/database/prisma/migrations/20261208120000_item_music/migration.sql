-- Background music choice per video idea (null = auto from the brief).
ALTER TABLE "ContentItem" ADD COLUMN "music" JSONB;
