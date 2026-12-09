import type { PrismaClient } from './generated/prisma/client.js';

/** Shown on a step whose worker stopped without finishing and whose queue entry is gone. */
export const LOST_STEP_MESSAGE =
  'The step stopped without finishing (its worker restarted or ran out of memory). Try it again.';

/** A queued or running step that has made no progress for this long may be lost. */
export const LOST_AFTER_MS = 10 * 60_000;

/**
 * Fails tracked steps that no queue holds any more (the worker died mid-job, or Redis lost its
 * data), so nothing shows "working" forever and the person, or autopilot, can try again. A step
 * counts as lost only when it made no progress for LOST_AFTER_MS and its id is not in `held`
 * (the generation-job ids every queue still holds). The video or research report it was making
 * fails with it.
 */
export async function releaseLostJobs(
  prisma: Pick<PrismaClient, 'generationJob' | 'video' | 'researchReport'>,
  held: ReadonlySet<string>,
  now = new Date(),
  limit = 200,
): Promise<number> {
  const quiet = await prisma.generationJob.findMany({
    where: {
      status: { in: ['QUEUED', 'RUNNING'] },
      updatedAt: { lt: new Date(now.getTime() - LOST_AFTER_MS) },
    },
    select: { id: true, ownerId: true, entityType: true, entityId: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  });
  let released = 0;
  for (const j of quiet.filter((x) => !held.has(x.id))) {
    const { count } = await prisma.generationJob.updateMany({
      where: { id: j.id, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', error: LOST_STEP_MESSAGE, finishedAt: now },
    });
    if (!count) continue;
    released++;
    if (j.entityType === 'video')
      await prisma.video.updateMany({
        where: { id: j.entityId, ownerId: j.ownerId, status: { in: ['QUEUED', 'RENDERING'] } },
        data: { status: 'FAILED', error: LOST_STEP_MESSAGE },
      });
    if (j.entityType === 'research_report')
      await prisma.researchReport.updateMany({
        where: { id: j.entityId, ownerId: j.ownerId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'FAILED', error: LOST_STEP_MESSAGE },
      });
  }
  return released;
}
