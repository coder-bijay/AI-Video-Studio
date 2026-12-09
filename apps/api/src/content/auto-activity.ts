import type { PrismaClient } from '@avs/database';

/** What auto mode is doing right now, for the banner: the step running and how long nothing changed. */
export interface AutoActivity {
  /** The step queued or running now (auto mode's own bookkeeping excluded), or null. */
  job: { type: string; status: 'QUEUED' | 'RUNNING'; progress: number; message: string | null; sinceSec: number } | null;
  /** Seconds since anything about this idea last changed (the idea itself or any of its steps). */
  idleSec: number;
}

/**
 * Looks at every step of one idea: its own (understand, script, produce), its research and fact
 * checks (on its reports) and its renders (on its videos).
 */
export async function autoActivity(db: PrismaClient, item: { id: string; updatedAt: Date }, now = new Date()): Promise<AutoActivity> {
  const [reports, videos] = await Promise.all([
    db.researchReport.findMany({ where: { contentItemId: item.id }, select: { id: true } }),
    db.video.findMany({ where: { scriptVersion: { script: { contentItemId: item.id } } }, select: { id: true } }),
  ]);
  const mine = {
    OR: [
      { entityType: 'ContentItem', entityId: item.id },
      { entityType: 'ResearchReport', entityId: { in: reports.map((r) => r.id) } },
      { entityType: 'Video', entityId: { in: videos.map((v) => v.id) } },
    ],
  };
  const [active, latest] = await Promise.all([
    db.generationJob.findFirst({
      where: { ...mine, type: { not: 'AUTOPILOT' }, status: { in: ['QUEUED', 'RUNNING'] } },
      orderBy: { updatedAt: 'desc' },
      select: { type: true, status: true, progress: true, message: true, updatedAt: true },
    }),
    db.generationJob.findFirst({ where: mine, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }),
  ]);
  const last = Math.max(item.updatedAt.getTime(), latest?.updatedAt.getTime() ?? 0);
  const secs = (t: number) => Math.max(0, Math.round((now.getTime() - t) / 1000));
  return {
    job: active
      ? {
          type: active.type,
          status: active.status as 'QUEUED' | 'RUNNING',
          progress: active.progress,
          message: active.message,
          sinceSec: secs(active.updatedAt.getTime()),
        }
      : null,
    idleSec: secs(last),
  };
}
