-- AlterTable
ALTER TABLE "ContentItem" ADD COLUMN     "mediaAssetIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Backfill from the media attached to the item's first message (stored there before this column existed).
-- Only the owner's own photos and videos are kept; the render re-checks them anyway.
UPDATE "ContentItem" c
SET "mediaAssetIds" = sub.ids
FROM (
  SELECT v."contentItemId" AS id, array_agg(a."id" ORDER BY x.ord) AS ids
  FROM "Conversation" v
  JOIN "Message" m ON m."conversationId" = v."id" AND m."role" = 'USER'
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(m."attachments"->'assetIds') = 'array' THEN m."attachments"->'assetIds' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS x(asset_id, ord)
  JOIN "Project" p ON p."id" = v."projectId"
  JOIN "Asset" a ON a."id" = x.asset_id AND a."ownerId" = p."ownerId" AND a."type" IN ('IMAGE', 'VIDEO')
  WHERE v."contentItemId" IS NOT NULL
  GROUP BY v."contentItemId"
) sub
WHERE c."id" = sub.id;
