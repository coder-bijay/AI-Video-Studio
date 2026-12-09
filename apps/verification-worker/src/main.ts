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
import { createRedis, createWorker, enqueueAutopilot, QUEUES, QueueClient, type Job } from '@avs/queue';
import type { ContentCategory, VerifyPayload } from '@avs/shared-types';
import { decideClaimStatus, POLICY_VERSION, thresholdFor } from '@avs/verification-core';

const cfg = loadConfig();
const log = createLogger('verification-worker');
const db = getPrisma();
const queue = new QueueClient(createRedis(cfg.REDIS_URL));
/** Claims loaded at a time (memory stays flat however long the script is). */
const CLAIM_BATCH = 25;

/** One page of a report's claims, with just what the decision reads. */
function claimBatch(reportId: string, cursor?: string) {
  return db.factClaim.findMany({
    where: { reportId, removed: false },
    orderBy: { id: 'asc' },
    take: CLAIM_BATCH,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      type: true,
      status: true,
      riskLevel: true,
      timeSensitive: true,
      updatedAt: true,
      evidence: {
        where: { excluded: false },
        select: {
          relation: true,
          sourceId: true,
          source: { select: { type: true, publisher: true, url: true, publishedAt: true, accessible: true } },
        },
      },
      reviews: { orderBy: { createdAt: 'desc' }, take: 1, select: { reviewerType: true, createdAt: true } },
    },
  });
}
type ClaimRow = Awaited<ReturnType<typeof claimBatch>>[number];

async function verify(p: VerifyPayload, progress: (n: number, m?: string) => Promise<void>) {
  const report = await db.researchReport.findUniqueOrThrow({ where: { id: p.reportId }, include: { contentItem: true } });
  if (report.status === 'FINALIZED') throw new Error('Report is finalized; start a new research run');
  const category = (report.contentItem.category ?? 'OTHER') as ContentCategory;

  // A few claims at a time, with only the fields the decision needs: a long script can have
  // dozens of claims, each with many sources, and the free plan gives this worker little memory.
  const total = await db.factClaim.count({ where: { reportId: report.id, removed: false } });
  let i = 0;
  let cursor: string | undefined;
  for (;;) {
    const claims = await claimBatch(report.id, cursor);
    if (!claims.length) break;
    cursor = claims[claims.length - 1]!.id;
    for (const c of claims) {
      i++;
      await progress((100 * (i - 1)) / Math.max(1, total), `Verifying claim ${i} of ${total}`);
      await decide(c);
    }
    if (claims.length < CLAIM_BATCH) break;
  }

  async function decide(c: ClaimRow) {
    const last = c.reviews[0];
    if (last?.reviewerType === 'HUMAN' && last.createdAt >= c.updatedAt) return;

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
    if (status === c.status && last?.reviewerType === 'SYSTEM') return;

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

/** Auto mode: the autopilot keeps verified facts only, locks them and writes the script. */
async function kickAutopilot(p: VerifyPayload) {
  const report = await db.researchReport.findUnique({ where: { id: p.reportId }, select: { contentItemId: true, contentItem: { select: { mode: true } } } });
  if (report?.contentItem.mode !== 'AUTO') return;
  const itemId = report.contentItemId;
  await enqueueAutopilot(
    queue,
    p.ownerId,
    itemId,
    (cid) => db.generationJob.create({ data: { ownerId: p.ownerId, type: 'AUTOPILOT', entityType: 'ContentItem', entityId: itemId, correlationId: cid } }),
    p.correlationId,
  );
}

const worker = createWorker(
  QUEUES.VERIFICATION,
  async (job: Job) => {
    const p = job.data as VerifyPayload;
    log.info('verify started', { jobId: p.jobId, correlationId: p.correlationId });
    await trackJob(db, p.jobId, p.ownerId, (ctx) => verify(p, ctx.progress));
    // After the job is recorded as finished, so the autopilot never sees it still running.
    await kickAutopilot(p);
  },
  createRedis(cfg.REDIS_URL),
  cfg.VERIFICATION_WORKER_CONCURRENCY,
);

/**
 * The fact check failed for good: its retries are used up, or the worker died mid-way (out of
 * memory, a restart) and the queue gave up on it. Record it, then wake auto mode, which says why it
 * stopped (or retries a passing failure by itself) instead of showing "checking" forever.
 */
worker.on('failed', (job, err) => {
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  const p = job.data as VerifyPayload;
  void (async () => {
    await db.generationJob.updateMany({
      where: { id: p.jobId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', error: (err?.message ?? 'unknown error').slice(0, 500) },
    });
    await kickAutopilot(p);
  })().catch((e: Error) => log.warn('could not report a failed fact check', { jobId: p.jobId, err: e.message }));
});
log.info('verification worker ready', { concurrency: cfg.VERIFICATION_WORKER_CONCURRENCY });
