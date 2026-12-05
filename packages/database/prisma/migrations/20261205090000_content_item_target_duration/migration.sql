-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN     "targetDurationSec" INTEGER;

-- Backfill from the length requested with the item's first message (stored there before this column existed).
UPDATE "ContentItem" c
SET "targetDurationSec" = (m."attachments"->>'targetDurationSec')::INTEGER
FROM "Conversation" v
JOIN "Message" m ON m."conversationId" = v."id"
WHERE v."contentItemId" = c."id"
  AND m."role" = 'USER'
  AND jsonb_typeof(m."attachments"->'targetDurationSec') = 'number'
  AND c."targetDurationSec" IS NULL;
