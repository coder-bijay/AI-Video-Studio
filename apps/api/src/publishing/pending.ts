import type { Prisma, PrismaClient } from '@uvs/database';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Cancels scheduled or queued posts of an item's videos when their approval stops being valid
 * (a new render, or a rejection). The worker would refuse them anyway; this makes it visible now.
 */
export async function cancelPendingPublishes(
  db: Db,
  where: { ownerId: string; contentItemId: string; videoId?: string },
  reason: string,
) {
  const jobs = await db.publishJob.findMany({
    where: { ...where, status: { in: ['SCHEDULED', 'QUEUED'] } },
    select: { id: true },
  });
  if (!jobs.length) return [];
  const ids = jobs.map((j) => j.id);
  const now = new Date();
  await db.publishJob.updateMany({
    where: { id: { in: ids } },
    data: { status: 'CANCELLED', cancelledAt: now, error: reason, errorKind: 'APPROVAL_STALE' },
  });
  await db.publishLog.createMany({
    data: ids.map((publishJobId) => ({
      publishJobId,
      level: 'warn',
      event: 'cancelled',
      message: reason,
    })),
  });
  return ids;
}
