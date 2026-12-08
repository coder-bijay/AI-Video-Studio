import type { PrismaClient } from './generated/prisma/client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);

export const DEAD_LETTER_MESSAGE =
  'This job could not be processed and was set aside. See Operations → Dead letters to retry it.';

/**
 * Marks the record behind a dead-lettered queue job as failed, if it is still waiting or running.
 * A job refused before its handler ran (for example an invalid payload) would otherwise stay
 * "queued" forever. Finished, cancelled and already-failed records are left alone.
 */
export async function markDeadLetterFailed(
  prisma: Pick<PrismaClient, 'generationJob' | 'publishJob'>,
  data: unknown,
): Promise<{ generationJobs: number; publishJobs: number }> {
  const d = (data ?? {}) as {
    ownerId?: unknown;
    generationJobId?: unknown;
    data?: { publishJobId?: unknown };
  };
  const ownerId = str(d.ownerId);
  if (!ownerId) return { generationJobs: 0, publishJobs: 0 };
  const generationJobId = str(d.generationJobId);
  const publishJobId = str(d.data?.publishJobId);
  const now = new Date();
  const [g, p] = await Promise.all([
    generationJobId
      ? prisma.generationJob.updateMany({
          where: { id: generationJobId, ownerId, status: { in: ['QUEUED', 'RUNNING'] } },
          data: { status: 'FAILED', error: DEAD_LETTER_MESSAGE, finishedAt: now },
        })
      : { count: 0 },
    publishJobId
      ? prisma.publishJob.updateMany({
          where: {
            id: publishJobId,
            ownerId,
            status: { in: ['QUEUED', 'UPLOADING', 'PROCESSING', 'SCHEDULED'] },
          },
          data: { status: 'FAILED', error: DEAD_LETTER_MESSAGE, errorKind: 'UNKNOWN' },
        })
      : { count: 0 },
  ]);
  return { generationJobs: g.count, publishJobs: p.count };
}
