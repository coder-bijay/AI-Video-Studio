/**
 * Publishing worker — Phases 11 and 12.
 * Re-checks exact-revision approval, refreshes tokens, reconciles before
 * uploading (so retries never blindly duplicate), uploads, polls processing,
 * and records every step in PublishLog. Each destination is independent.
 */
import { decryptSecret, encryptSecret, loadConfig } from '@avs/config';
import { getPrisma, timed, trackJob, type JobContext } from '@avs/database';
import { createLogger } from '@avs/logger';
import { createAdapters } from '@avs/publishing-core';
import { createRedis, createWorker, QUEUES, type Job } from '@avs/queue';
import type { PublishPayload } from '@avs/shared-types';
import { ObjectStorage } from '@avs/storage';
import { isPublishable } from '@avs/verification-core';

const cfg = loadConfig();
const log = createLogger('publishing-worker');
const db = getPrisma();
const adapters = createAdapters(process.env);
const storage = new ObjectStorage({
  endpoint: cfg.S3_ENDPOINT,
  region: cfg.S3_REGION,
  bucket: cfg.S3_BUCKET,
  accessKeyId: cfg.S3_ACCESS_KEY,
  secretAccessKey: cfg.S3_SECRET_KEY,
});
const keys = { k1: cfg.ENCRYPTION_KEY };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const logEvent = (publishJobId: string, event: string, detail: Record<string, unknown> = {}) =>
  db.publishLog.create({ data: { publishJobId, event, detail: detail as object } });

async function publish(p: PublishPayload, ctx: JobContext) {
  const pj = await db.publishJob.findUniqueOrThrow({
    where: { id: p.publishJobId },
    include: { socialAccount: true, video: { include: { approvals: true, scriptVersion: { include: { script: { include: { contentItem: true } } } } } } },
  });
  if (pj.status === 'CANCELLED' || pj.status === 'PUBLISHED') return;

  // Approval may have changed since the request was accepted — check again.
  const approval = pj.video.approvals.filter((a) => a.revision === pj.revision).sort((a, b) => +b.createdAt - +a.createdAt)[0] ?? null;
  const check = isPublishable(pj.video, approval);
  if (pj.video.revision !== pj.revision || !check.ok) {
    await db.publishJob.update({ where: { id: pj.id }, data: { status: 'FAILED', lastError: check.reason ?? 'Revision changed' } });
    await logEvent(pj.id, 'blocked', { reason: check.reason });
    return;
  }

  const adapter = adapters[pj.platform];
  const acct = pj.socialAccount;
  let accessToken = decryptSecret(acct.accessTokenEnc, keys);
  if (acct.expiresAt && acct.expiresAt.getTime() < Date.now() + 60_000) {
    if (!acct.refreshTokenEnc) {
      await db.socialAccount.update({ where: { id: acct.id }, data: { status: 'EXPIRED' } });
      throw new Error('Access token expired and no refresh token is stored; reconnect the account');
    }
    try {
      const t = await adapter.refresh(decryptSecret(acct.refreshTokenEnc, keys));
      accessToken = t.accessToken;
      await db.socialAccount.update({
        where: { id: acct.id },
        data: {
          accessTokenEnc: encryptSecret(t.accessToken, cfg.ENCRYPTION_KEY),
          expiresAt: t.expiresAt,
          ...(t.refreshToken ? { refreshTokenEnc: encryptSecret(t.refreshToken, cfg.ENCRYPTION_KEY) } : {}),
        },
      });
      await logEvent(pj.id, 'token_refreshed');
    } catch (e) {
      await db.socialAccount.update({ where: { id: acct.id }, data: { status: 'EXPIRED' } });
      throw e;
    }
  }

  await db.publishJob.update({ where: { id: pj.id }, data: { status: 'UPLOADING', attempts: { increment: 1 } } });
  await ctx.progress(10, 'Checking for an existing post');
  let result = await adapter.reconcile(accessToken, pj.idempotencyKey);
  if (result) {
    await logEvent(pj.id, 'reconciled', { remoteId: result.remoteId });
  } else {
    await ctx.progress(30, 'Uploading');
    const videoUrl = await storage.downloadUrl(pj.video.storageKey!, 3600);
    result = await timed(
      ctx,
      { provider: pj.platform.toLowerCase(), operation: 'publish', projectId: pj.video.scriptVersion.script.contentItem.projectId },
      () =>
        adapter.publish(accessToken, {
          videoUrl,
          title: pj.title,
          description: pj.description,
          hashtags: pj.hashtags,
          privacy: pj.privacy as 'public' | 'unlisted' | 'private',
          scheduledAt: pj.scheduledAt ?? undefined,
          idempotencyKey: pj.idempotencyKey,
        }),
    );
    await logEvent(pj.id, 'uploaded', { remoteId: result.remoteId });
  }
  await db.publishJob.update({ where: { id: pj.id }, data: { remoteId: result.remoteId, remoteUrl: result.url } });

  // Poll processing (bounded); a still-processing post is not an error.
  for (let i = 0; i < 10 && result.status === 'PROCESSING'; i++) {
    await ctx.progress(60 + i * 4, 'Waiting for platform processing');
    await sleep(30_000);
    result = await adapter.status(accessToken, result.remoteId);
  }
  const status = result.status === 'SCHEDULED' ? 'SCHEDULED' : 'PUBLISHED';
  await db.publishJob.update({ where: { id: pj.id }, data: { status, remoteUrl: result.url, lastError: null } });
  await logEvent(pj.id, status.toLowerCase(), { remoteId: result.remoteId, url: result.url });
  await db.contentItem.update({ where: { id: pj.video.scriptVersion.script.contentItemId }, data: { status: 'PUBLISHED' } });
}

createWorker(
  QUEUES.PUBLISHING,
  async (job: Job) => {
    const p = job.data as PublishPayload;
    log.info('publish started', { jobId: p.jobId, publishJobId: p.publishJobId, correlationId: p.correlationId });
    try {
      await trackJob(db, p.jobId, p.ownerId, (ctx) => publish(p, ctx));
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 500) : 'Publish failed';
      await db.publishJob.update({ where: { id: p.publishJobId }, data: { status: 'FAILED', lastError: message } });
      await logEvent(p.publishJobId, 'failed', { error: message, attempt: job.attemptsMade + 1 });
      throw e;
    }
  },
  createRedis(cfg.REDIS_URL),
  cfg.PUBLISH_WORKER_CONCURRENCY,
);
log.info('publishing worker ready', { concurrency: cfg.PUBLISH_WORKER_CONCURRENCY });
