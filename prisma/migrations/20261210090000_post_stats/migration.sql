-- Post-publish analytics on each post.
ALTER TABLE "PublishJob" ADD COLUMN "statsViews" INTEGER;
ALTER TABLE "PublishJob" ADD COLUMN "statsLikes" INTEGER;
ALTER TABLE "PublishJob" ADD COLUMN "statsComments" INTEGER;
ALTER TABLE "PublishJob" ADD COLUMN "statsAt" TIMESTAMP(3);
