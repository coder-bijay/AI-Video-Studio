-- Account deletion (DELETE /users/me → worker) failed for anyone who had approved or published a
-- video: these two foreign keys were RESTRICT, so deleting the User row was refused even though the
-- same delete cascades the approvals and publish jobs away through Project → … → Video.
-- Both rows always belong to the same owner as the video, so they cascade with it.

-- DropForeignKey
ALTER TABLE "Approval" DROP CONSTRAINT "Approval_reviewerId_fkey";

-- DropForeignKey
ALTER TABLE "PublishJob" DROP CONSTRAINT "PublishJob_socialAccountId_fkey";

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishJob" ADD CONSTRAINT "PublishJob_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
