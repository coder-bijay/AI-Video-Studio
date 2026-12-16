-- The chat reply an item was created from (nullable, additive): one item per reply.
ALTER TABLE "ContentItem" ADD COLUMN "sourceMessageId" UUID;
CREATE UNIQUE INDEX "ContentItem_sourceMessageId_key" ON "ContentItem"("sourceMessageId");
