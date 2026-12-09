import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Prisma, type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  accessTokenFor,
  captionWithTags,
  checkDestination,
  PLATFORM_INFO,
  PlatformError,
  type PublishContext,
  type PublishMetadata,
  type RemoteStatus,
  type SocialAdapter,
  type TokenCipher,
} from '@uvs/publishing-core';
import type { Platform } from '@uvs/shared-types';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import { sha256 } from '@uvs/storage';
import {
  type Destination,
  PUBLISH_JOBS,
  type PublishJobPayload,
  publishJobPayloadSchema,
} from '@uvs/validation';

export interface PublishStorage {
  getBytes(key: string): Promise<Uint8Array>;
  presignDownload(key: string, ttlSec?: number, filename?: string): Promise<string>;
}

export interface PublishDeps {
  prisma: PrismaClient;
  storage: PublishStorage;
  cipher: TokenCipher | null;
  /** The adapters, or a function giving the current ones (keys saved in the app change them). */
  adapters:
    | Record<Platform, SocialAdapter | null>
    | (() => Promise<Record<Platform, SocialAdapter | null>>);
  logger: Logger;
  tempDir: string;
  pollMs: number;
  maxPolls: number;
  /** Puts a follow-up attempt (a poll, or a schedule that arrived early) on the queue. */
  requeue: (payload: PublishJobPayload, jobId: string, delayMs: number) => Promise<void>;
}

type Meta = Omit<Destination, 'socialAccountId'>;

/** Ends the job for good: the reason is stored and shown, and BullMQ does not retry. */
class FinalFailure extends UnrecoverableError {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
  }
}

export const queueJobId = (id: string, attempt: number) =>
  `${PUBLISH_JOBS.publish}__${id}__${String(attempt)}`;

/**
 * publishing.publish (P12-BE-05). One destination per job:
 * re-check the approval → refresh the token → reconcile → check live limits → verify the file →
 * upload → poll processing (as delayed follow-up jobs) → published.
 * The upload handle is saved the moment the platform returns it, and a retry first looks for an
 * earlier post (by marker or caption) so a lost response never leads to a second post.
 */
export function createPublishHandler(deps: PublishDeps): JobHandler {
  const { prisma, storage, logger } = deps;
  return async (bull) => {
    const parsed = publishJobPayloadSchema.safeParse(bull.data);
    if (!parsed.success) throw new InvalidPayloadError('Invalid publishing.publish payload');
    const payload = parsed.data;
    const { ownerId, data } = payload;
    const job = await prisma.publishJob.findFirst({
      where: { id: data.publishJobId, ownerId },
      include: {
        socialAccount: true,
        video: {
          include: {
            outputAsset: true,
            posterAsset: true,
            formats: { include: { outputAsset: true } },
          },
        },
      },
    });
    if (!job) return { skipped: 'missing' };
    if (['PUBLISHED', 'CANCELLED', 'FAILED'].includes(job.status)) return { skipped: job.status };

    const log = (
      level: 'info' | 'warn' | 'error',
      event: string,
      message: string,
      extra?: Prisma.InputJsonValue,
    ) =>
      prisma.publishLog.create({
        data: { publishJobId: job.id, level, event, message, ...(extra ? { data: extra } : {}) },
      });
    const next = (delayMs: number) =>
      deps.requeue(
        { ...payload, data: { ...data, attempt: data.attempt + 1 } },
        queueJobId(job.id, data.attempt + 1),
        delayMs,
      );

    // A scheduled post that woke up early waits for its time.
    if (
      job.status === 'SCHEDULED' &&
      job.scheduledAt &&
      job.scheduledAt.getTime() - Date.now() > 5_000
    ) {
      await next(job.scheduledAt.getTime() - Date.now());
      return { waiting: job.scheduledAt.toISOString() };
    }

    const platform = job.platform;
    const label = PLATFORM_INFO[platform].label;
    const meta = job.metadata as unknown as Meta;
    const caption = captionWithTags(meta.caption, meta.hashtags);
    const file = join(deps.tempDir, 'publish', `${job.id}.mp4`);

    const fail = async (
      kind: string,
      message: string,
      extra: Prisma.PublishJobUpdateInput = {},
    ): Promise<never> => {
      await prisma.publishJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: message, errorKind: kind, ...extra },
      });
      await log('error', 'failed', message, { kind });
      logger.warn({ publishJobId: job.id, platform, kind }, 'publish failed');
      throw new FinalFailure(kind, message);
    };

    try {
      // 1. The exact approval must still stand (it may have been withdrawn after scheduling).
      const [approval, newer] = await Promise.all([
        prisma.approval.findFirst({ where: { id: job.approvalId, ownerId } }),
        prisma.video.count({
          where: {
            contentItemId: job.contentItemId,
            revision: { gt: job.revision },
            status: { not: 'FAILED' },
          },
        }),
      ]);
      const v = job.video;
      // The file this job sends: the main file, or one extra format of the same revision. The
      // approval must cover that exact file (by checksum), and so must the file on record.
      const format = job.format ? (v.formats.find((f) => f.preset === job.format) ?? null) : null;
      const approvedFile = job.format
        ? (approval?.formatChecksums as Record<string, string> | null)?.[job.format]
        : approval?.checksum;
      const fileOnRecord = job.format ? format?.checksum : v.checksum;
      if (
        !approval ||
        approval.decision !== 'APPROVED' ||
        approval.revokedAt ||
        approval.videoId !== job.videoId ||
        approval.revision !== job.revision ||
        approvedFile !== job.checksum ||
        v.status !== 'READY' ||
        fileOnRecord !== job.checksum ||
        newer > 0
      )
        return await fail(
          'APPROVAL_STALE',
          `Revision ${String(job.revision)} is no longer approved, so it was not published`,
        );

      // 2. A usable token.
      const acct = job.socialAccount;
      const adapter = (typeof deps.adapters === 'function' ? await deps.adapters() : deps.adapters)[
        platform
      ];
      if (!adapter || !deps.cipher)
        return await fail('CONFIG', `${label} publishing is not set up on this server`);
      if (acct.status !== 'CONNECTED')
        return await fail('AUTH', `The ${label} account needs to be reconnected before publishing`);
      let token: string;
      try {
        token = (
          await accessTokenFor(acct, deps.cipher, adapter, async (u) => {
            await prisma.socialAccount.update({ where: { id: acct.id }, data: u });
          })
        ).accessToken;
      } catch (err) {
        if (err instanceof PlatformError && err.kind === 'AUTH') {
          await prisma.socialAccount.update({
            where: { id: acct.id },
            data: {
              status: /revok/i.test(err.message) ? 'REVOKED' : 'EXPIRED',
              lastError: err.message,
              lastCheckedAt: new Date(),
            },
          });
          return await fail('AUTH', `${err.message}. Reconnect the account, then retry.`);
        }
        throw err;
      }
      const ctx: PublishContext = {
        accessToken: token,
        account: { remoteId: acct.remoteId, handle: acct.handle },
      };

      const applyStatus = async (s: RemoteStatus, remoteId: string) => {
        if (s.state === 'PUBLISHED') {
          await prisma.publishJob.update({
            where: { id: job.id },
            data: {
              status: 'PUBLISHED',
              remoteId,
              remotePostId: s.remotePostId ?? remoteId,
              remoteUrl: s.url ?? null,
              publishedAt: new Date(),
              error: null,
              errorKind: null,
            },
          });
          await prisma.contentItem.updateMany({
            where: { id: job.contentItemId, ownerId, status: { in: ['APPROVED', 'IN_REVIEW'] } },
            data: { status: 'PUBLISHED' },
          });
          await log('info', 'published', `Published on ${label}${s.url ? `: ${s.url}` : ''}`);
          logger.info({ publishJobId: job.id, platform }, 'published');
          return { published: s.url ?? remoteId };
        }
        if (s.state === 'FAILED')
          // The platform rejected the upload; forget the handle so a retry uploads again.
          return fail('REJECTED', s.error ?? `${label} rejected the video`, { remoteId: null });
        const polls = job.polls + 1;
        if (polls > deps.maxPolls)
          return fail(
            'TIMEOUT',
            `${label} is still processing the video. Retry later to check again.`,
            {
              remoteId,
              polls,
            },
          );
        await prisma.publishJob.update({
          where: { id: job.id },
          data: { status: 'PROCESSING', remoteId, polls, ...(s.url ? { remoteUrl: s.url } : {}) },
        });
        if (job.polls === 0) await log('info', 'processing', `${label} is processing the video`);
        await next(deps.pollMs);
        return { processing: remoteId };
      };

      // 3. Already uploaded: only ask how it is going.
      if (job.remoteId)
        return await applyStatus(await adapter.status(ctx, job.remoteId), job.remoteId);

      // 4. Reconcile: an earlier attempt may have posted even though we never saw the answer.
      if (job.attempts > 0) {
        const found = await adapter.find(
          ctx,
          { marker: job.marker, caption },
          job.startedAt ?? job.createdAt,
        );
        if (found && found.state !== 'FAILED') {
          await log(
            'warn',
            'reconciled',
            `Found the post from an earlier attempt on ${label}; not uploading again`,
          );
          return await applyStatus(found, found.remotePostId ?? job.marker);
        }
      }

      // 5. Live limits and metadata rules, checked again at send time.
      const out = format ? format.outputAsset : job.video.outputAsset;
      if (!out) return await fail('APPROVAL_STALE', 'The approved video file is missing');
      const limits = await adapter.limits(ctx);
      if (!limits.canPost)
        throw new PlatformError(
          'RATE_LIMIT',
          limits.reason ?? `${label} is not accepting posts right now`,
        );
      const settings = job.video.settings as { width?: number; height?: number };
      const facts = format
        ? {
            durationSec: format.durationSec,
            sizeBytes: format.sizeBytes,
            width: format.width,
            height: format.height,
          }
        : {
            durationSec: job.video.durationSec ?? 0,
            sizeBytes: job.video.sizeBytes ?? 0,
            width: settings.width ?? 0,
            height: settings.height ?? 0,
          };
      const check = checkDestination(platform, meta, facts, limits);
      if (check.errors.length)
        return await fail('INVALID', check.errors.map((e) => e.message).join('; '));

      // 6. The bytes must be the approved file.
      const bytes = await storage.getBytes(out.storageKey);
      if (sha256(bytes) !== job.checksum)
        return await fail(
          'OUTPUT_TAMPERED',
          'The stored video no longer matches the approved file',
        );
      await mkdir(join(deps.tempDir, 'publish'), { recursive: true });
      await writeFile(file, bytes);
      let thumbnail: PublishMetadata['thumbnail'] = null;
      if (PLATFORM_INFO[platform].capabilities.customThumbnail) {
        // The user's pick, else the designed thumbnail of the main format (P24-06), else a poster.
        const thumbId =
          meta.thumbnailAssetId ??
          (format ? format.posterAssetId : (job.video.thumbnailAssetId ?? job.video.posterAssetId));
        const thumb = thumbId
          ? await prisma.asset.findFirst({ where: { id: thumbId, ownerId, status: 'READY' } })
          : null;
        if (thumb)
          thumbnail = { bytes: await storage.getBytes(thumb.storageKey), mimeType: thumb.mimeType };
      }
      const publicUrl = await storage.presignDownload(out.storageKey, 2 * 3600);

      // 7. Upload. The handle is saved before anything else can go wrong.
      await prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'UPLOADING',
          attempts: { increment: 1 },
          startedAt: job.startedAt ?? new Date(),
          error: null,
          errorKind: null,
        },
      });
      await log('info', 'uploading', `Uploading to ${label} (attempt ${String(job.attempts + 1)})`);
      const { remoteId } = await adapter.upload(
        ctx,
        { path: file, sizeBytes: bytes.byteLength, publicUrl, durationSec: facts.durationSec },
        {
          title: meta.title,
          caption: meta.caption,
          hashtags: meta.hashtags,
          privacy: meta.privacy,
          thumbnail,
          coverTimeSec: meta.coverTimeSec,
          publishAt: null,
          madeForKids: meta.madeForKids,
          aiGenerated: true,
        },
        job.marker,
      );
      await prisma.publishJob.update({
        where: { id: job.id },
        data: { remoteId, status: 'PROCESSING' },
      });
      await log('info', 'uploaded', `Sent to ${label}`);
      await recordUsage(
        prisma,
        {
          ownerId,
          kind: 'PUBLISH',
          provider: platform.toLowerCase(),
          model: adapter.mode,
          quantity: 1,
          unit: 'uploads',
          contentItemId: job.contentItemId,
          publishJobId: job.id,
        },
        (err) => {
          logger.warn({ err: (err as Error).message }, 'usage not recorded');
        },
      );
      return await applyStatus(await adapter.status(ctx, remoteId), remoteId);
    } catch (err) {
      if (err instanceof FinalFailure) throw err;
      const pe = err instanceof PlatformError ? err : null;
      const message = pe?.message ?? 'Publishing failed unexpectedly';
      const retryable = pe ? pe.retryable : true;
      const last = bull.attemptsMade + 1 >= (bull.opts.attempts ?? 1);
      if (pe?.kind === 'AUTH') {
        await prisma.socialAccount.update({
          where: { id: job.socialAccountId },
          data: { status: 'EXPIRED', lastError: pe.message, lastCheckedAt: new Date() },
        });
      }
      if (!retryable || last) return await fail(pe?.kind ?? 'UNKNOWN', message);
      // Retry with backoff. Status goes back to queued; the next attempt reconciles first.
      await prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: job.remoteId ? 'PROCESSING' : 'QUEUED',
          error: message,
          errorKind: pe?.kind ?? 'UNKNOWN',
        },
      });
      await log('warn', 'retrying', `${message}; trying again shortly`);
      if (!pe)
        logger.error(
          { publishJobId: job.id, err: (err as Error).message },
          'unexpected publish error',
        );
      throw err instanceof Error ? err : new Error(message);
    } finally {
      await rm(file, { force: true });
    }
  };
}
