-- Owner decision 2026-12-07: checking facts against sources is optional (off by default).
ALTER TABLE "ContentItem" ADD COLUMN "factCheck" BOOLEAN NOT NULL DEFAULT false;
