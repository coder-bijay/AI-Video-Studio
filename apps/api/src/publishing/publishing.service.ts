import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { LONG_VIDEO_SEC, parseScriptContent, scriptChapters } from '@uvs/ai-core';
import { timestamp } from '@uvs/shared-types';
import type { Prisma, PrismaClient, PublishJob, PublishLog, SocialAccount } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { checkDestination, type Issue, PLATFORM_INFO, PlatformError } from '@uvs/publishing-core';
import {
  type Destination,
  formatInZone,
  type ListPublishJobsQuery,
  localTimeToUtc,
  PUBLISH_JOBS,
  type PublishJobPayload,
  type PublishNow,
  type SchedulePublish,
} from '@uvs/validation';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { QueueService } from '../infra/queue.service.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';
import { SocialService } from '../social/social.service.js';

const MIN_LEAD_MS = 2 * 60_000;
const MAX_LEAD_MS = 180 * 24 * 3600_000;

const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);

export const publishQueueJobId = (jobId: string, attempt: number) =>
  `${PUBLISH_JOBS.publish}__${jobId}__${String(attempt)}`;

type JobRow = PublishJob & {
  socialAccount: Pick<SocialAccount, 'displayName' | 'handle' | 'status'>;
  logs?: PublishLog[];
};

export const toPublishJobView = (j: JobRow) => ({
  id: j.id,
  requestId: j.requestId,
  contentItemId: j.contentItemId,
  videoId: j.videoId,
  revision: j.revision,
  checksum: j.checksum,
  format: j.format,
  platform: j.platform,
  socialAccountId: j.socialAccountId,
  account: {
    displayName: j.socialAccount.displayName,
    handle: j.socialAccount.handle,
    status: j.socialAccount.status,
  },
  metadata: j.metadata,
  scheduledAt: j.scheduledAt?.toISOString() ?? null,
  timezone: j.timezone,
  scheduledLocal: j.scheduledAt && j.timezone ? formatInZone(j.scheduledAt, j.timezone) : null,
  status: j.status,
  remotePostId: j.remotePostId,
  remoteUrl: j.remoteUrl,
  stats:
    j.statsAt === null
      ? null
      : {
          views: j.statsViews,
          likes: j.statsLikes,
          comments: j.statsComments,
          at: j.statsAt.toISOString(),
        },
  attempts: j.attempts,
  error: j.error,
  errorKind: j.errorKind,
  publishedAt: j.publishedAt?.toISOString() ?? null,
  cancelledAt: j.cancelledAt?.toISOString() ?? null,
  createdAt: j.createdAt.toISOString(),
  updatedAt: j.updatedAt.toISOString(),
  canRetry: j.status === 'FAILED',
  canCancel: j.status === 'SCHEDULED' || j.status === 'QUEUED',
  logs: j.logs?.map((l) => ({
    at: l.at.toISOString(),
    level: l.level,
    event: l.event,
    message: l.message,
  })),
});
export type PublishJobView = ReturnType<typeof toPublishJobView>;

/** Stable JSON (sorted keys) so the same request always hashes the same. */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);

/**
 * Publishing (Phase 12). Only the exact approved revision can be published (AC-12.2), every
 * destination is tracked on its own (AC-12.3), and repeats and retries reconcile instead of
 * posting twice (AC-12.4).
 */
interface FileFacts {
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
}

/** A post's calendar day: when it was published, else when it is scheduled, else when it was made. */
const inRange = (gte: Date, lt: Date): Prisma.PublishJobWhereInput[] => [
  { publishedAt: { gte, lt } },
  { publishedAt: null, scheduledAt: { gte, lt } },
  { publishedAt: null, scheduledAt: null, createdAt: { gte, lt } },
];

@Injectable()
export class PublishingService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly approvals: ApprovalsService,
    private readonly social: SocialService,
    private readonly queues: QueueService,
  ) {}

  /** Suggested metadata per platform from the approved script (title, caption, hashtags). */
  async defaults(ownerId: string, videoId: string) {
    const v = assertFound(
      await this.prisma.video.findFirst({
        where: { id: videoId, ownerId },
        include: {
          scriptVersion: true,
          contentItem: true,
          scenes: { orderBy: { index: 'asc' }, select: { startSec: true, durationSec: true } },
        },
      }),
      'Video',
    );
    const content = parseScriptContent(v.scriptVersion.content);
    const m = content.success ? content.data.metadata : null;
    const title = (m?.title ?? v.contentItem.title).slice(0, 100);
    const caption =
      m?.caption ||
      [content.success ? content.data.hook : '', content.success ? content.data.cta : '']
        .filter(Boolean)
        .join('\n\n');
    // Older videos may still hold public domain photos from before stock was removed; their
    // credits are still listed as a courtesy. New pictures are all original.
    const credited = await this.prisma.mediaSelection.findMany({
      where: { scriptVersionId: v.scriptVersionId, ownerId, asset: { attribution: { not: null } } },
      orderBy: { sceneIndex: 'asc' },
      select: { asset: { select: { attribution: true, provider: true } } },
    });
    const credits = [
      ...new Set(
        credited
          .filter((c) => c.asset.provider === 'openverse')
          .map((c) => c.asset.attribution ?? '')
          .filter((a) => a && !a.startsWith('Plain background')),
      ),
    ];
    const creditBlock = credits.length ? `\n\nImage credits:\n${credits.join('\n')}` : '';
    // Chapters at the rendered times, for videos long enough for YouTube to show them.
    const times = v.scenes.map((s) => ({
      start: s.startSec ?? 0,
      end: (s.startSec ?? 0) + (s.durationSec ?? 0),
    }));
    const chapters =
      content.success &&
      (v.durationSec ?? 0) >= LONG_VIDEO_SEC &&
      times.length === content.data.scenes.length &&
      !/^0?0:00\b/m.test(m?.description ?? '')
        ? scriptChapters(content.data, times)
        : [];
    const chapterBlock = chapters.length
      ? `\n\n${chapters.map((c) => `${timestamp(c.start)} ${c.title}`).join('\n')}`
      : '';
    return {
      title,
      description: `${m?.description ?? caption}${chapterBlock}${creditBlock}`.slice(0, 5000),
      caption,
      hashtags: (m?.hashtags ?? []).map((h) => h.replace(/^#/, '')),
      durationSec: v.durationSec,
      width: (v.settings as { width?: number }).width ?? null,
      height: (v.settings as { height?: number }).height ?? null,
    };
  }

  /**
   * The chosen accounts, each connected by the video's own project: a kids' channel never
   * receives another project's video.
   */
  private async accountsFor(ownerId: string, contentItemId: string, ds: Destination[]) {
    const { projectId } = await this.prisma.contentItem.findFirstOrThrow({
      where: { id: contentItemId, ownerId },
      select: { projectId: true },
    });
    const accounts = await this.prisma.socialAccount.findMany({
      where: {
        ownerId,
        id: { in: ds.map((d) => d.socialAccountId) },
        status: { not: 'DISCONNECTED' },
      },
    });
    for (const d of ds) {
      const a = accounts.find((x) => x.id === d.socialAccountId);
      if (!a)
        throw unprocessable('ACCOUNT_NOT_FOUND', 'One of the chosen accounts is not connected', {
          socialAccountId: d.socialAccountId,
        });
      if (a.projectId !== projectId)
        throw unprocessable(
          'ACCOUNT_NOT_IN_PROJECT',
          `${a.displayName} is connected to another project. Connect it in this project's settings first.`,
          { socialAccountId: a.id },
        );
    }
    return accounts;
  }

  /** Validates destinations against platform rules and the accounts' live limits (P12-BE-02). */
  private async checkAll(
    ownerId: string,
    ds: Destination[],
    accounts: SocialAccount[],
    factsFor: (d: Destination) => FileFacts,
  ) {
    const problems: {
      socialAccountId: string;
      platform: string;
      account: string;
      errors: Issue[];
    }[] = [];
    const warnings: { socialAccountId: string; platform: string; warnings: Issue[] }[] = [];
    for (const d of ds) {
      const a = accounts.find((x) => x.id === d.socialAccountId);
      if (!a) continue;
      const label = `${PLATFORM_INFO[a.platform].label} (${a.displayName})`;
      if (a.status !== 'CONNECTED') {
        problems.push({
          socialAccountId: a.id,
          platform: a.platform,
          account: label,
          errors: [
            {
              field: 'account',
              message:
                a.status === 'NEEDS_PERMISSIONS'
                  ? 'This account is missing a permission; reconnect it'
                  : 'This account needs to be reconnected',
            },
          ],
        });
        continue;
      }
      let limits = null;
      if (a.platform === 'TIKTOK') {
        try {
          const { accessToken } = await this.social.token(a);
          limits =
            (await (
              await this.social.adapters()
            ).TIKTOK?.limits({
              accessToken,
              account: { remoteId: a.remoteId, handle: a.handle },
            })) ?? null;
        } catch (err) {
          if (err instanceof PlatformError)
            throw new AppError(HttpStatus.BAD_GATEWAY, 'PLATFORM_ERROR', err.message);
          throw err;
        }
      }
      const r = checkDestination(a.platform, d, factsFor(d), limits);
      const errors = [...r.errors];
      if (d.thumbnailAssetId && PLATFORM_INFO[a.platform].capabilities.customThumbnail) {
        const img = await this.prisma.asset.findFirst({
          where: {
            id: d.thumbnailAssetId,
            ownerId,
            kind: 'IMAGE',
            status: 'READY',
            deletedAt: null,
          },
        });
        if (!img)
          errors.push({ field: 'thumbnailAssetId', message: 'Choose one of your ready images' });
      }
      if (errors.length)
        problems.push({ socialAccountId: a.id, platform: a.platform, account: label, errors });
      if (r.warnings.length)
        warnings.push({ socialAccountId: a.id, platform: a.platform, warnings: r.warnings });
    }
    if (problems.length)
      throw unprocessable('METADATA_INVALID', 'Some destinations need changes before publishing', {
        problems,
      });
    return warnings;
  }

  /** Dry run for the confirmation step: the same checks, nothing is created. */
  async preview(ownerId: string, videoId: string, dto: PublishNow | SchedulePublish) {
    const { video } = await this.approvals.assertPublishable(
      ownerId,
      videoId,
      dto.revision,
      dto.checksum,
    );
    const files = await this.filesFor(ownerId, video, dto);
    const accounts = await this.accountsFor(ownerId, video.contentItemId, dto.destinations);
    const warnings = await this.checkAll(ownerId, dto.destinations, accounts, (d) => files.of(d));
    const at = 'schedule' in dto ? this.scheduleTime(dto.schedule) : null;
    return {
      ok: true,
      warnings,
      scheduledAt: at?.toISOString() ?? null,
      scheduledLocal: at && 'schedule' in dto ? formatInZone(at, dto.schedule.timezone) : null,
    };
  }

  private facts(v: {
    durationSec: number | null;
    sizeBytes: number | null;
    settings: Prisma.JsonValue;
  }): FileFacts {
    const s = v.settings as { width?: number; height?: number };
    return {
      durationSec: v.durationSec ?? 0,
      sizeBytes: v.sizeBytes ?? 0,
      width: s.width ?? 0,
      height: s.height ?? 0,
    };
  }

  /**
   * The file each destination sends: the main file, or an extra format of the same revision.
   * Every extra format named must be covered by the standing approval (checked one by one).
   */
  private async filesFor(
    ownerId: string,
    video: { id: string; revision: number; checksum: string | null } & Parameters<
      PublishingService['facts']
    >[0],
    dto: PublishNow | SchedulePublish,
  ) {
    const main = (video.settings as { preset?: string }).preset;
    const key = (d: Destination) => (d.format && d.format !== main ? d.format : '');
    const files = new Map<string, FileFacts & { checksum: string; format: string | null }>([
      ['', { ...this.facts(video), checksum: video.checksum ?? '', format: null }],
    ]);
    for (const d of dto.destinations) {
      const k = key(d);
      if (files.has(k)) continue;
      const { format } = await this.approvals.assertPublishable(
        ownerId,
        video.id,
        dto.revision,
        dto.checksum,
        k,
      );
      if (!format) continue;
      files.set(k, {
        durationSec: format.durationSec,
        sizeBytes: format.sizeBytes,
        width: format.width,
        height: format.height,
        checksum: format.checksum,
        format: format.preset,
      });
    }
    const of = (d: Destination) => {
      const f = files.get(key(d));
      if (!f) throw new Error('unreachable: file not resolved');
      return f;
    };
    return { of };
  }

  /** Wall-clock time in a zone → UTC, refusing skipped (DST) times and times too soon or too far. */
  private scheduleTime(s: { localTime: string; timezone: string }, now = new Date()) {
    const r = localTimeToUtc(s.localTime, s.timezone);
    if (!r.ok)
      throw unprocessable(
        r.reason === 'NONEXISTENT' ? 'SCHEDULE_TIME_NONEXISTENT' : 'SCHEDULE_TIME_INVALID',
        r.reason === 'NONEXISTENT'
          ? `${s.localTime} does not exist in ${s.timezone} (the clocks skip it for daylight saving)`
          : 'That date and time is not valid',
      );
    const lead = r.utc.getTime() - now.getTime();
    if (lead < MIN_LEAD_MS)
      throw unprocessable('SCHEDULE_TOO_SOON', 'Schedule at least 2 minutes ahead, or publish now');
    if (lead > MAX_LEAD_MS)
      throw unprocessable('SCHEDULE_TOO_FAR', 'Schedule at most 180 days ahead');
    return r.utc;
  }

  async publish(
    ownerId: string,
    videoId: string,
    dto: PublishNow | SchedulePublish,
    requestId?: string,
  ) {
    const schedule = 'schedule' in dto ? dto.schedule : null;
    const payloadHash = createHash('sha256')
      .update(
        stable({
          videoId,
          revision: dto.revision,
          checksum: dto.checksum,
          destinations: dto.destinations,
          schedule,
        }),
      )
      .digest('hex');

    // Idempotency first: a repeated request returns what the first one created (P12-QA-02).
    const replay = await this.replay(ownerId, dto.idempotencyKey, payloadHash);
    if (replay) return replay;

    const { video, approval } = await this.approvals.assertPublishable(
      ownerId,
      videoId,
      dto.revision,
      dto.checksum,
    );
    const files = await this.filesFor(ownerId, video, dto);
    const accounts = await this.accountsFor(ownerId, video.contentItemId, dto.destinations);
    const warnings = await this.checkAll(ownerId, dto.destinations, accounts, (d) => files.of(d));
    const scheduledAt = schedule ? this.scheduleTime(schedule) : null;

    const taken = await this.prisma.publishJob.findMany({
      where: {
        videoId: video.id,
        socialAccountId: { in: accounts.map((a) => a.id) },
        status: { notIn: ['FAILED', 'CANCELLED'] },
      },
      include: { socialAccount: true },
    });
    if (taken.length) {
      // The same request may have committed between our first check and now (double submit).
      const raced = await this.replay(ownerId, dto.idempotencyKey, payloadHash);
      if (raced) return raced;
      throw conflict(
        'ALREADY_PUBLISHED',
        `Revision ${String(video.revision)} is already ${taken[0]?.status === 'PUBLISHED' ? 'published' : 'being published'} to ${taken.map((t) => t.socialAccount.displayName).join(', ')}`,
        { jobIds: taken.map((t) => t.id) },
      );
    }

    let created: { request: { id: string }; jobs: JobRow[] };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const request = await tx.publishRequest.create({
          data: {
            ownerId,
            videoId: video.id,
            revision: video.revision,
            checksum: video.checksum ?? '',
            approvalId: approval.id,
            idempotencyKey: dto.idempotencyKey,
            payloadHash,
            scheduledAt,
            timezone: schedule?.timezone ?? null,
          },
        });
        const jobs: JobRow[] = [];
        for (const d of dto.destinations) {
          const a = accounts.find((x) => x.id === d.socialAccountId);
          if (!a) continue;
          const { socialAccountId: _, format: __, ...metadata } = d;
          const file = files.of(d);
          const job = await tx.publishJob.create({
            data: {
              ownerId,
              requestId: request.id,
              contentItemId: video.contentItemId,
              videoId: video.id,
              revision: video.revision,
              checksum: file.checksum,
              format: file.format,
              approvalId: approval.id,
              socialAccountId: a.id,
              platform: a.platform,
              metadata: metadata,
              scheduledAt,
              timezone: schedule?.timezone ?? null,
              status: scheduledAt ? 'SCHEDULED' : 'QUEUED',
              marker: `uvs${randomBytes(8).toString('hex')}`,
              logs: {
                create: {
                  level: 'info',
                  event: scheduledAt ? 'scheduled' : 'queued',
                  message:
                    scheduledAt && schedule
                      ? `Confirmed; scheduled for ${formatInZone(scheduledAt, schedule.timezone)}`
                      : 'Confirmed; queued to publish now',
                  data: {
                    revision: video.revision,
                    checksum: file.checksum,
                    ...(file.format ? { format: file.format } : {}),
                  },
                },
              },
            },
            include: { socialAccount: true },
          });
          jobs.push(job);
        }
        return { request, jobs };
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        const again = await this.replay(ownerId, dto.idempotencyKey, payloadHash);
        if (again) return again;
        throw conflict(
          'ALREADY_PUBLISHED',
          'This revision is already being published to one of these accounts',
        );
      }
      throw err;
    }

    const correlationId = requestId ?? randomUUID();
    const delayMs = scheduledAt ? scheduledAt.getTime() - Date.now() : 0;
    for (const job of created.jobs) await this.enqueue(ownerId, job, 0, correlationId, delayMs);
    this.logger.info(
      {
        requestId: created.request.id,
        videoId: video.id,
        destinations: created.jobs.length,
        scheduled: !!scheduledAt,
      },
      'publish requested',
    );
    return { ...(await this.requestView(ownerId, created.request.id)), replayed: false, warnings };
  }

  private async replay(ownerId: string, key: string, payloadHash: string) {
    const existing = await this.prisma.publishRequest.findUnique({
      where: { ownerId_idempotencyKey: { ownerId, idempotencyKey: key } },
    });
    if (!existing) return null;
    if (existing.payloadHash !== payloadHash)
      throw conflict(
        'IDEMPOTENCY_KEY_REUSED',
        'This request id was already used for a different publish',
      );
    return { ...(await this.requestView(ownerId, existing.id)), replayed: true, warnings: [] };
  }

  private async requestView(ownerId: string, id: string) {
    const r = await this.prisma.publishRequest.findFirstOrThrow({
      where: { id, ownerId },
      include: { jobs: { include: { socialAccount: true }, orderBy: { createdAt: 'asc' } } },
    });
    return {
      requestId: r.id,
      videoId: r.videoId,
      revision: r.revision,
      scheduledAt: r.scheduledAt?.toISOString() ?? null,
      jobs: r.jobs.map(toPublishJobView),
    };
  }

  /** Puts one attempt on the queue; a failure to queue marks only that destination failed. */
  private async enqueue(
    ownerId: string,
    job: PublishJob,
    attempt: number,
    correlationId: string,
    delayMs = 0,
  ) {
    const payload: PublishJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: job.id,
      data: { publishJobId: job.id, attempt },
    };
    try {
      await this.queues.enqueue('publishing', PUBLISH_JOBS.publish, payload, {
        jobId: publishQueueJobId(job.id, attempt),
        delayMs,
      });
    } catch {
      await this.prisma.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          error: 'Could not be queued; retry when the service is back',
          errorKind: 'QUEUE',
          logs: {
            create: { level: 'error', event: 'queue_failed', message: 'Could not be queued' },
          },
        },
      });
    }
  }

  async list(ownerId: string, q: ListPublishJobsQuery) {
    const where: Prisma.PublishJobWhereInput = {
      ownerId,
      ...(q.videoId ? { videoId: q.videoId } : {}),
      ...(q.contentItemId ? { contentItemId: q.contentItemId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.platform ? { platform: q.platform } : {}),
      ...(q.from && q.to ? { OR: inRange(new Date(q.from), new Date(q.to)) } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.publishJob.count({ where }),
      this.prisma.publishJob.findMany({
        where,
        include: { socialAccount: true },
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map(toPublishJobView), total, page: q.page, pageSize: q.pageSize };
  }

  /**
   * Post-publish analytics: reads views, likes and comments back from each platform for the
   * owner's published posts of the last 90 days (or one post), at most 30 per call, skipping
   * posts read in the last 15 minutes unless one post is asked for. One post's failure (an
   * expired account, a deleted post) is counted and never stops the others.
   */
  async refreshStats(ownerId: string, id?: string) {
    if (id) await this.job(ownerId, id); // 404 for another owner's post
    const now = Date.now();
    const posts = await this.prisma.publishJob.findMany({
      where: {
        ownerId,
        status: 'PUBLISHED',
        remotePostId: { not: null },
        ...(id
          ? { id }
          : {
              publishedAt: { gte: new Date(now - 90 * 86_400_000) },
              OR: [{ statsAt: null }, { statsAt: { lt: new Date(now - 15 * 60_000) } }],
            }),
      },
      include: { socialAccount: true },
      orderBy: { publishedAt: 'desc' },
      take: 30,
    });
    if (id && !posts.length)
      throw conflict('NOT_PUBLISHED', 'Only published posts have views and likes to read');
    let updated = 0;
    let failed = 0;
    for (const p of posts) {
      try {
        if (p.socialAccount.status !== 'CONNECTED') throw new Error('account not connected');
        const s = await this.social.postStats(p.socialAccount, p.remotePostId ?? '');
        await this.prisma.publishJob.update({
          where: { id: p.id },
          data: {
            statsViews: s.views,
            statsLikes: s.likes,
            statsComments: s.comments,
            statsAt: new Date(),
          },
        });
        updated++;
      } catch (err) {
        failed++;
        this.logger.warn({ jobId: p.id, reason: (err as Error).message }, 'post stats not read');
      }
    }
    return { updated, failed };
  }

  /** Totals over the owner's published posts that have been read at least once. */
  async statsSummary(ownerId: string) {
    const [agg, posts] = await Promise.all([
      this.prisma.publishJob.aggregate({
        where: { ownerId, status: 'PUBLISHED', statsAt: { not: null } },
        _sum: { statsViews: true, statsLikes: true, statsComments: true },
        _max: { statsAt: true },
        _count: { _all: true },
      }),
      this.prisma.publishJob.count({ where: { ownerId, status: 'PUBLISHED' } }),
    ]);
    return {
      published: posts,
      measured: agg._count._all,
      views: agg._sum.statsViews ?? 0,
      likes: agg._sum.statsLikes ?? 0,
      comments: agg._sum.statsComments ?? 0,
      lastReadAt: agg._max.statsAt?.toISOString() ?? null,
    };
  }

  private async job(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.publishJob.findFirst({
        where: { id, ownerId },
        include: { socialAccount: true, logs: { orderBy: { at: 'asc' } } },
      }),
      'Publish job',
    );
  }

  async get(ownerId: string, id: string) {
    return toPublishJobView(await this.job(ownerId, id));
  }

  /**
   * Retries a failed destination. The approval and account are checked again; the worker then
   * reconciles (looks for an earlier post) before uploading, so a retry never posts twice.
   */
  async retry(ownerId: string, id: string, requestId?: string) {
    const j = await this.job(ownerId, id);
    if (j.status !== 'FAILED') throw conflict('NOT_RETRYABLE', 'Only failed posts can be retried');
    await this.approvals.assertPublishable(ownerId, j.videoId, j.revision, j.checksum);
    const a = await this.social.owned(ownerId, j.socialAccountId).catch(() => null);
    if (!a || a.status !== 'CONNECTED')
      throw unprocessable(
        'ACCOUNT_NOT_READY',
        'Reconnect this account on the Integrations page, then retry',
      );
    const future = j.scheduledAt && j.scheduledAt.getTime() > Date.now();
    try {
      await this.prisma.publishJob.update({
        where: { id: j.id },
        data: {
          status: future ? 'SCHEDULED' : 'QUEUED',
          error: null,
          errorKind: null,
          logs: { create: { level: 'info', event: 'retry', message: 'Retry requested' } },
        },
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002')
        throw conflict(
          'ALREADY_PUBLISHED',
          'Another post of this revision to this account is active',
        );
      throw err;
    }
    const delay = future && j.scheduledAt ? j.scheduledAt.getTime() - Date.now() : 0;
    await this.enqueue(ownerId, j, j.attempts + 1 + j.polls, requestId ?? randomUUID(), delay);
    return this.get(ownerId, j.id);
  }

  /** Cancels a post that has not started uploading (P12-FE-04). */
  async cancel(ownerId: string, id: string) {
    const j = await this.job(ownerId, id);
    if (j.status !== 'SCHEDULED' && j.status !== 'QUEUED')
      throw conflict(
        'NOT_CANCELLABLE',
        j.status === 'PUBLISHED'
          ? 'This post is already published'
          : 'This post is already being uploaded or has ended',
      );
    const done = await this.prisma.publishJob.updateMany({
      where: { id: j.id, status: { in: ['SCHEDULED', 'QUEUED'] } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    if (done.count !== 1) throw conflict('NOT_CANCELLABLE', 'This post just started uploading');
    await this.prisma.publishLog.create({
      data: {
        publishJobId: j.id,
        level: 'info',
        event: 'cancelled',
        message: 'Cancelled by the user',
      },
    });
    // Best effort: the worker also skips cancelled posts.
    for (let n = 0; n <= j.attempts + j.polls + 1; n++)
      await this.queues.remove('publishing', publishQueueJobId(j.id, n));
    return this.get(ownerId, j.id);
  }
}
