/**
 * Verification worker — Phase 6.
 * Compares evidence per claim, applies risk/category/freshness policy, and records a
 * SYSTEM VerificationReview for each decision. Claims carrying a human decision made
 * after their last edit are left alone: humans always have the final word.
 */
import './tracing';
import { loadConfig } from '@avs/config';
import { getPrisma, trackJob } from '@avs/database';
import { createLogger } from '@avs/logger';
import { createRedis, createWorker, QUEUES, type Job } from '@avs/queue';
import type { ContentCategory, VerifyPayload } from '@avs/shared-types';
import { decideClaimStatus, POLICY_VERSION, thresholdFor } from '@avs/verification-core';

const cfg = loadConfig();
const log = createLogger('verification-worker');
const db = getPrisma();

async function verify(p: VerifyPayload, progress: (n: number, m?: string) => Promise<void>) {
  const report = await db.researchReport.findUniqueOrThrow({ where: { id: p.reportId }, include: { contentItem: true } });
  if (report.status === 'FINALIZED') throw new Error('Report is finalized; start a new research run');
  const category = (report.contentItem.category ?? 'OTHER') as ContentCategory;

  const claims = await db.factClaim.findMany({
    where: { reportId: report.id, removed: false },
    include: {
      evidence: { where: { excluded: false }, include: { source: true } },
      reviews: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

  let i = 0;
  for (const c of claims) {
    await progress((100 * i++) / Math.max(1, claims.length), `Verifying claim ${i} of ${claims.length}`);
    const last = c.reviews[0];
    if (last?.reviewerType === 'HUMAN' && last.createdAt >= c.updatedAt) continue;

    const threshold = thresholdFor(c.riskLevel, category, c.timeSensitive);
    const status = decideClaimStatus(
      c.type,
      c.evidence.map((e) => ({
        relation: e.relation,
        sourceType: e.source.type,
        publisher: e.source.publisher ?? e.source.url,
        publishedAt: e.source.publishedAt,
        accessible: e.source.accessible,
      })),
      threshold,
    );
    if (status === c.status && last?.reviewerType === 'SYSTEM') continue;

    await db.$transaction([
      db.factClaim.update({ where: { id: c.id }, data: { status, checkedAt: new Date() } }),
      db.verificationReview.create({
        data: {
          claimId: c.id,
          reviewerType: 'SYSTEM',
          decision: status === 'VERIFIED' || status === 'NOT_APPLICABLE' ? 'APPROVE' : 'REJECT',
          resultingStatus: status,
          rationale: `Automated: ${c.evidence.length} usable evidence item(s); threshold ${JSON.stringify(threshold)}`,
          policyVersion: POLICY_VERSION,
          sourcesConsidered: c.evidence.map((e) => e.sourceId),
        },
      }),
    ]);
  }
  await db.researchReport.update({ where: { id: report.id }, data: { status: 'AWAITING_REVIEW' } });
}

createWorker(
  QUEUES.VERIFICATION,
  async (job: Job) => {
    const p = job.data as VerifyPayload;
    log.info('verify started', { jobId: p.jobId, correlationId: p.correlationId });
    await trackJob(db, p.jobId, p.ownerId, (ctx) => verify(p, ctx.progress));
  },
  createRedis(cfg.REDIS_URL),
  cfg.VERIFICATION_WORKER_CONCURRENCY,
);
log.info('verification worker ready', { concurrency: cfg.VERIFICATION_WORKER_CONCURRENCY });
