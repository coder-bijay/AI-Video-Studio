-- AlterTable
ALTER TABLE "ResearchReport" ADD COLUMN     "error" TEXT;

-- Repair reports left RUNNING/PENDING by research jobs that already failed or were cancelled
-- (before this release the worker never marked the report). Reports with a job still queued
-- or running are left alone.
UPDATE "ResearchReport" r
SET "status" = 'FAILED',
    "error" = 'The research job stopped before finishing (it failed or was cancelled).'
WHERE r."status" IN ('RUNNING', 'PENDING')
  AND EXISTS (
    SELECT 1 FROM "GenerationJob" j
    WHERE j."entityId" = r."id" AND j."type" = 'RESEARCH' AND j."status" IN ('FAILED', 'CANCELLED')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "GenerationJob" j
    WHERE j."entityId" = r."id" AND j."type" = 'RESEARCH' AND j."status" IN ('QUEUED', 'RUNNING')
  );

-- Items those reports left in RESEARCHING go back to CLASSIFIED (ready to research again),
-- unless a newer report is still pending or running.
UPDATE "ContentItem" c
SET "status" = 'CLASSIFIED'
WHERE c."status" = 'RESEARCHING'
  AND EXISTS (SELECT 1 FROM "ResearchReport" r WHERE r."contentItemId" = c."id" AND r."status" = 'FAILED')
  AND NOT EXISTS (SELECT 1 FROM "ResearchReport" r WHERE r."contentItemId" = c."id" AND r."status" IN ('PENDING', 'RUNNING'));
