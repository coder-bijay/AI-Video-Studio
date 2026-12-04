/**
 * Phase 5 — research report lifecycle around one research attempt.
 *
 *   PENDING/FAILED/RUNNING ──run──▶ RUNNING ──ok──▶ (the job sets AWAITING_REVIEW)
 *                                      └──throws/cancelled──▶ FAILED + reason,
 *                                         content item back to CLASSIFIED if it was RESEARCHING
 *
 * Every attempt (including BullMQ retries) passes through here, so a report never stays
 * RUNNING after its job has stopped. A redelivered job for a report that already reached
 * review or was finalized does nothing.
 */
import { JobCancelledError, type PrismaClient } from '@avs/database';

export type ResearchStatus = 'PENDING' | 'RUNNING' | 'AWAITING_REVIEW' | 'FINALIZED' | 'FAILED';

export interface ResearchReportStore {
  /** null when the report no longer exists. */
  status(reportId: string): Promise<ResearchStatus | null>;
  markRunning(reportId: string): Promise<void>;
  markFailed(reportId: string, reason: string): Promise<void>;
}

const DONE: ReadonlySet<ResearchStatus> = new Set(['AWAITING_REVIEW', 'FINALIZED']);

export function failureReason(e: unknown): string {
  if (e instanceof JobCancelledError) return 'Research was cancelled. Run research again to continue.';
  const msg = e instanceof Error ? e.message : 'Unknown error';
  // Connection strings or tokens should never be in these messages; strip URL credentials anyway.
  return msg.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//<redacted>@').slice(0, 500);
}

export async function trackResearch(store: ResearchReportStore, reportId: string, run: () => Promise<void>): Promise<'ran' | 'skipped'> {
  const status = await store.status(reportId);
  if (status === null || DONE.has(status)) return 'skipped';
  await store.markRunning(reportId);
  try {
    await run();
    return 'ran';
  } catch (e) {
    await store.markFailed(reportId, failureReason(e));
    throw e; // trackJob records the job failure; BullMQ retries / dead-letters
  }
}

export function prismaResearchReportStore(db: PrismaClient): ResearchReportStore {
  return {
    async status(reportId) {
      const r = await db.researchReport.findUnique({ where: { id: reportId }, select: { status: true } });
      return r ? r.status : null;
    },
    async markRunning(reportId) {
      await db.researchReport.update({ where: { id: reportId }, data: { status: 'RUNNING', error: null } });
    },
    async markFailed(reportId, reason) {
      await db.$transaction(async (tx) => {
        // Never downgrade a report a concurrent attempt already moved on.
        const r = await tx.researchReport.updateMany({
          where: { id: reportId, status: { in: ['PENDING', 'RUNNING'] } },
          data: { status: 'FAILED', error: reason },
        });
        if (r.count === 0) return;
        const report = await tx.researchReport.findUniqueOrThrow({ where: { id: reportId }, select: { contentItemId: true } });
        await tx.contentItem.updateMany({ where: { id: report.contentItemId, status: 'RESEARCHING' }, data: { status: 'CLASSIFIED' } });
      });
    },
  };
}
