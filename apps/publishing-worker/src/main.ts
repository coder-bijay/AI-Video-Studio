/**
 * Publishing worker — Phases 11 and 12.
 * Re-checks exact-revision approval, refreshes tokens, reconciles before
 * uploading (so retries never blindly duplicate), uploads, polls processing,
 * and records every step in PublishLog. Each destination is independent.
 */
import './tracing';
import { decryptSecret, encryptSecret, loadConfig } from '@avs/config';
import { getPrisma, timed, trackJob, type JobContext } from '@avs/database';
import { createLogger } from '@avs/logger';
import { appCredentialKey, createAdapters, decodeAppCredentials, type PlatformAdapter } from '@avs/publishing-core';
import type { Platform } from '@avs/shared-types';
import { createRedis, createWorker, QUEUES, type Job } from '@avs/queue';
import type { PublishPayload } from '@avs/shared-types';
import { ObjectStorage, sniffMime } from '@avs/storage';
import { isPublishable } from '@avs/verification-core';

const cfg = loadConfig();
const log = createLogger('publishing-worker');
const db = getPrisma();
const storage = new ObjectStorage({
  endpoint: cfg.S3_ENDPOINT,
  region: cfg.S3_REGION,
  bucket: cfg.S3_BUCKET,
  accessKeyId: cfg.S3_ACCESS_KEY,
  secretAccessKey: cfg.S3_SECRET_KEY,
  publicEndpoint: cfg.S3_PUBLIC_ENDPOINT || undefined,
});
const keys = { k1: cfg.ENCRYPTION_KEY };
/** The account owner's app keys (saved in the UI), with the server .env as fallback. */
async function adapterFor(ownerId: string, platform: Platform): Promise<PlatformAdapter> {
  const rows = await db.providerCredential.findMany({ where: { ownerId, provider: appCredentialKey(platform) }, select: { provider: true, secretEnc: true } });
  const apps = cfg.ENCRYPTION_KEY ? decodeAppCredentials(rows, (enc) => decryptSecret(enc, keys)) : {};
  return createAdapters(cfg, apps)[platform];
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const logEvent = (publishJobId: string, event: string, detail: Record<string, unknown> = {}) =>
  db.publishLog.create({ data: { publishJobId, event, detail: detail as object } });

type LoadedJob = NonNullable<Awaited<ReturnType<typeof loadJob>>>;
const loadJob = (id: string) =>
  db.publishJob.findUniqueOrThrow({
    where: { id },
    include: {
      socialAccount: true,
      thumbnail: true,
      video: { include: { approvals: true, formats: true, scriptVersion: { include: { script: { include: { contentItem: true } } } } } },
    },
  });

/**
 * Sets the custom thumbnail once the post exists. A refused thumbnail never fails a
 * successful upload: it is logged with an actionable reason and can be retried on its own.
 */
async function applyThumbnail(pj: LoadedJob, adapter: PlatformAdapter, accessToken: string, remoteId: string) {
  if (!pj.thumbnail || pj.thumbnailSetAt) return;
  try {
    if (!adapter.setThumbnail) throw new Error(`${pj.platform} does not accept custom thumbnails`);
    const data = await storage.getBuffer(pj.thumbnail.storageKey);
    const mime = sniffMime(data.subarray(0, 16));
    if (!mime || mime !== pj.thumbnail.mimeType || !adapter.capabilities().thumbnail.mimeTypes.includes(mime)) {
      throw new Error('Thumbnail file content does not match an accepted image type');
    }
    await adapter.setThumbnail(accessToken, remoteId, { data, mimeType: mime });
    await db.publishJob.update({ where: { id: pj.id }, data: { thumbnailSetAt: new Date() } });
    await logEvent(pj.id, 'thumbnail_set', { assetId: pj.thumbnail.id });
  } catch (e) {
    const reason = e instanceof Error ? e.message.slice(0, 300) : 'Thumbnail failed';
    await logEvent(pj.id, 'thumbnail_failed', { assetId: pj.thumbnail.id, reason });
    log.warn('thumbnail failed', { publishJobId: pj.id, reason });
  }
}

async function publish(p: PublishPayload, ctx: JobContext) {
  const pj = await loadJob(p.publishJobId);
  if (pj.status === 'CANCELLED') return;
  // Thumbnail-only retry: the post already exists, so only the thumbnail is (re)applied.
  const thumbnailOnly = Boolean(pj.remoteId) && ['PUBLISHED', 'SCHEDULED'].includes(pj.status);
  if (pj.status === 'PUBLISHED' && !(thumbnailOnly && pj.thumbnail && !pj.thumbnailSetAt)) return;

  // Approval may have changed since the request was accepted — check again.
  const approval = pj.video.approvals.filter((a) => a.revision === pj.revision).sort((a, b) => +b.createdAt - +a.createdAt)[0] ?? null;
  // A job for an extra frame posts that file, and only while it is still the one approved.
  const format = pj.format ? (pj.video.formats.find((f) => f.preset === pj.format) ?? { preset: pj.format, checksum: '' }) : null;
  const check = isPublishable(pj.video, approval, format);
  if (pj.video.revision !== pj.revision || !check.ok) {
    if (thumbnailOnly) {
      // The post is already live: leave its status alone, just refuse the thumbnail change.
      await logEvent(pj.id, 'thumbnail_failed', { reason: `Approval no longer valid for this revision: ${check.reason ?? 'revision changed'}` });
      return;
    }
    await db.publishJob.update({ where: { id: pj.id }, data: { status: 'FAILED', lastError: check.reason ?? 'Revision changed' } });
    await logEvent(pj.id, 'blocked', { reason: check.reason });
    return;
  }

  const acct = pj.socialAccount;
  const adapter = await adapterFor(acct.ownerId, pj.platform);
  if (!adapter.capabilities().configured) throw new Error(`${pj.platform} app keys are missing; add them on the Social accounts page`);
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

  if (thumbnailOnly && pj.remoteId) {
    await ctx.progress(50, 'Setting thumbnail');
    await applyThumbnail(pj, adapter, accessToken, pj.remoteId);
    return;
  }

  await db.publishJob.update({ where: { id: pj.id }, data: { status: 'UPLOADING', attempts: { increment: 1 } } });
  await ctx.progress(10, 'Checking for an existing post');
  let result = await adapter.reconcile(accessToken, pj.idempotencyKey);
  if (result) {
    await logEvent(pj.id, 'reconciled', { remoteId: result.remoteId });
  } else {
    await ctx.progress(30, 'Uploading');
    // The adapter fetches the bytes from inside the private network, not the browser endpoint.
    const fileKey = pj.format ? pj.video.formats.find((f) => f.preset === pj.format)!.storageKey : pj.video.storageKey!;
    const videoUrl = await storage.internalDownloadUrl(fileKey, 3600);
    // Platforms that download the file themselves (Instagram) need the internet-facing address.
    const publicVideoUrl = await storage.downloadUrl(fileKey, 3600);
    result = await timed(
      ctx,
      { provider: pj.platform.toLowerCase(), operation: 'publish', projectId: pj.video.scriptVersion.script.contentItem.projectId },
      () =>
        adapter.publish(accessToken, {
          videoUrl,
          publicVideoUrl,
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
  // Right after upload/reconcile, so a crash later still leaves the thumbnail applied.
  if (pj.thumbnail) {
    await ctx.progress(55, 'Setting thumbnail');
    await applyThumbnail(pj, adapter, accessToken, result.remoteId);
  }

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
