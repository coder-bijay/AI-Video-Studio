import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@uvs/database';
import { QUEUE_NAMES, type QueueName } from '@uvs/queue';
import { type QueueEnvelopeV1, queueEnvelopeV1Schema } from '@uvs/validation';
import { approvalState } from '../approvals/approval-state.js';
import { conflict, notFound } from '../common/errors.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { jobLabel, linksForJobs } from './job-links.js';

const DAY = 86400_000;
const ACCOUNT_ATTENTION = ['NEEDS_PERMISSIONS', 'EXPIRED', 'REVOKED', 'ERROR'] as const;
const PLATFORM_LABEL = { YOUTUBE: 'YouTube', INSTAGRAM: 'Instagram', TIKTOK: 'TikTok' } as const;

export type NotificationKind =
  'JOB_FAILED' | 'REVIEW_READY' | 'PUBLISHED' | 'PUBLISH_FAILED' | 'ACCOUNT_ATTENTION';

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string;
  at: string;
  unread: boolean;
}

const percentile = (sorted: number[], p: number) =>
  sorted.length ? (sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0) : 0;
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Dashboard, notifications, usage and operations (Phase 13). Everything is read from the same
 * records the workers write, so what is shown is the real state (AC-13.1), and every query is
 * scoped to the owner.
 */
@Injectable()
export class OperationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly queues: QueueService,
  ) {}

  /** Videos whose newest revision is ready and waiting for a decision. */
  private async awaitingReview(ownerId: string, take = 50) {
    const videos = await this.prisma.video.findMany({
      where: { ownerId, status: { not: 'FAILED' }, contentItem: { status: { not: 'ARCHIVED' } } },
      select: {
        id: true,
        revision: true,
        status: true,
        checksum: true,
        contentItemId: true,
        completedAt: true,
        contentItem: { select: { title: true } },
      },
      orderBy: { revision: 'desc' },
      take: 500,
    });
    const newest = new Map<string, (typeof videos)[number]>();
    for (const v of videos) if (!newest.has(v.contentItemId)) newest.set(v.contentItemId, v);
    const candidates = [...newest.values()].filter((v) => v.status === 'READY');
    const approvals = await this.prisma.approval.findMany({
      where: { ownerId, videoId: { in: candidates.map((v) => v.id) } },
    });
    return candidates
      .filter((v) => approvalState(v, approvals, false) === 'PENDING')
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
      .slice(0, take);
  }

  async dashboard(ownerId: string) {
    const since30 = new Date(Date.now() - 30 * DAY);
    const since7 = new Date(Date.now() - 7 * DAY);
    const [
      projects,
      itemsByStatus,
      claimsToReview,
      review,
      scheduled,
      published30,
      failedJobs7,
      failedPosts7,
      recentItems,
      upcoming,
      recentPosts,
      running,
      accounts,
      cost30,
    ] = await Promise.all([
      this.prisma.project.count({ where: { ownerId, status: { not: 'ARCHIVED' } } }),
      this.prisma.contentItem.groupBy({
        by: ['status'],
        where: { ownerId },
        _count: { _all: true },
      }),
      this.prisma.factClaim.count({
        where: {
          ownerId,
          status: { in: ['NEEDS_HUMAN_REVIEW', 'CONTRADICTED', 'UNVERIFIED'] },
          report: { contentItem: { status: { in: ['RESEARCHING', 'VERIFYING'] } } },
        },
      }),
      this.awaitingReview(ownerId),
      this.prisma.publishJob.count({ where: { ownerId, status: 'SCHEDULED' } }),
      this.prisma.publishJob.count({
        where: { ownerId, status: 'PUBLISHED', publishedAt: { gte: since30 } },
      }),
      this.prisma.generationJob.count({
        where: { ownerId, status: 'FAILED', updatedAt: { gte: since7 } },
      }),
      this.prisma.publishJob.count({
        where: { ownerId, status: 'FAILED', updatedAt: { gte: since7 } },
      }),
      this.prisma.contentItem.findMany({
        where: { ownerId, status: { not: 'ARCHIVED' } },
        orderBy: { updatedAt: 'desc' },
        take: 6,
        select: {
          id: true,
          title: true,
          status: true,
          updatedAt: true,
          project: { select: { id: true, name: true } },
        },
      }),
      this.prisma.publishJob.findMany({
        where: { ownerId, status: 'SCHEDULED' },
        orderBy: { scheduledAt: 'asc' },
        take: 5,
        include: { socialAccount: { select: { displayName: true } } },
      }),
      this.prisma.publishJob.findMany({
        where: { ownerId, status: { in: ['PUBLISHED', 'FAILED'] } },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        include: { socialAccount: { select: { displayName: true } } },
      }),
      this.prisma.generationJob.findMany({
        where: { ownerId, status: { in: ['QUEUED', 'RUNNING'] } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      this.prisma.socialAccount.count({
        where: { ownerId, status: { in: [...ACCOUNT_ATTENTION] } },
      }),
      this.prisma.usageEvent.aggregate({
        where: { ownerId, createdAt: { gte: since30 } },
        _sum: { costUsd: true },
      }),
    ]);
    const runningLinks = await linksForJobs(this.prisma, ownerId, running);
    const post = (j: (typeof recentPosts)[number]) => ({
      id: j.id,
      platform: j.platform,
      account: j.socialAccount.displayName,
      status: j.status,
      scheduledAt: j.scheduledAt?.toISOString() ?? null,
      publishedAt: j.publishedAt?.toISOString() ?? null,
      remoteUrl: j.remoteUrl,
      error: j.error,
      contentItemId: j.contentItemId,
      revision: j.revision,
    });
    const byStatus = Object.fromEntries(itemsByStatus.map((g) => [g.status, g._count._all]));
    return {
      counts: {
        projects,
        contentItems: itemsByStatus.reduce((n, g) => n + g._count._all, 0),
        inProgress:
          (byStatus.RESEARCHING ?? 0) +
          (byStatus.VERIFYING ?? 0) +
          (byStatus.SCRIPTING ?? 0) +
          (byStatus.PRODUCING ?? 0) +
          (byStatus.CLASSIFYING ?? 0),
        pendingVerification: (byStatus.VERIFYING ?? 0) + (byStatus.RESEARCHING ?? 0),
        claimsToReview,
        awaitingApproval: review.length,
        scheduledPosts: scheduled,
        published30d: published30,
        failed7d: failedJobs7 + failedPosts7,
        accountsNeedingAttention: accounts,
        estimatedCost30dUsd: round(Number(cost30._sum.costUsd ?? 0), 4),
      },
      itemsByStatus: byStatus,
      recentItems: recentItems.map((i) => ({
        id: i.id,
        title: i.title,
        status: i.status,
        updatedAt: i.updatedAt.toISOString(),
        project: i.project,
      })),
      awaitingApproval: review.slice(0, 5).map((v) => ({
        videoId: v.id,
        revision: v.revision,
        contentItemId: v.contentItemId,
        title: v.contentItem.title,
        readyAt: v.completedAt?.toISOString() ?? null,
      })),
      upcomingPosts: upcoming.map(post),
      recentPosts: recentPosts.map(post),
      runningJobs: running.map((j) => ({
        id: j.id,
        type: j.type,
        label: jobLabel(j.type),
        status: j.status,
        progress: j.progress,
        createdAt: j.createdAt.toISOString(),
        ...runningLinks.get(j.id),
      })),
    };
  }

  /**
   * Notifications are derived from what happened (P13-FE-02): failed jobs, revisions ready for
   * review, published or failed posts, and accounts that need reconnecting. Nothing to keep in
   * sync; "read" is a timestamp per user.
   */
  async notifications(ownerId: string, days = 30) {
    const since = new Date(Date.now() - days * DAY);
    const [user, failed, review, posts, accounts] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: ownerId },
        select: { notificationsReadAt: true },
      }),
      this.prisma.generationJob.findMany({
        where: { ownerId, status: 'FAILED', updatedAt: { gte: since } },
        orderBy: { updatedAt: 'desc' },
        take: 30,
      }),
      this.awaitingReview(ownerId, 20),
      this.prisma.publishJob.findMany({
        where: { ownerId, status: { in: ['PUBLISHED', 'FAILED'] }, updatedAt: { gte: since } },
        orderBy: { updatedAt: 'desc' },
        take: 30,
        include: { socialAccount: { select: { displayName: true } } },
      }),
      this.prisma.socialAccount.findMany({
        where: { ownerId, status: { in: [...ACCOUNT_ATTENTION] } },
      }),
    ]);
    const links = await linksForJobs(this.prisma, ownerId, failed);
    const readAt = user.notificationsReadAt?.getTime() ?? 0;
    const items: Omit<NotificationView, 'unread'>[] = [
      ...failed.map((j) => {
        const l = links.get(j.id);
        return {
          id: `job:${j.id}`,
          kind: 'JOB_FAILED' as const,
          title: `${jobLabel(j.type)} failed${l?.title ? ` · ${l.title}` : ''}`,
          body: j.error,
          link: l?.link ?? '/operations',
          at: (j.finishedAt ?? j.updatedAt).toISOString(),
        };
      }),
      ...review.map((v) => ({
        id: `review:${v.id}`,
        kind: 'REVIEW_READY' as const,
        title: `Revision ${String(v.revision)} is ready for review · ${v.contentItem.title}`,
        body: 'Watch it and approve or request changes.',
        link: `/content/${v.contentItemId}/review?video=${v.id}`,
        at: (v.completedAt ?? new Date(0)).toISOString(),
      })),
      ...posts.map((p) =>
        p.status === 'PUBLISHED'
          ? {
              id: `post:${p.id}`,
              kind: 'PUBLISHED' as const,
              title: `Published on ${PLATFORM_LABEL[p.platform]} · ${p.socialAccount.displayName}`,
              body: p.remoteUrl,
              link: p.remoteUrl ?? `/publishing?videoId=${p.videoId}`,
              at: (p.publishedAt ?? p.updatedAt).toISOString(),
            }
          : {
              id: `post:${p.id}`,
              kind: 'PUBLISH_FAILED' as const,
              title: `Post to ${PLATFORM_LABEL[p.platform]} failed · ${p.socialAccount.displayName}`,
              body: p.error,
              link: `/publishing?videoId=${p.videoId}`,
              at: p.updatedAt.toISOString(),
            },
      ),
      ...accounts.map((a) => ({
        id: `account:${a.id}:${a.status}`,
        kind: 'ACCOUNT_ATTENTION' as const,
        title: `${PLATFORM_LABEL[a.platform]} account ${a.displayName} needs attention`,
        body:
          a.lastError ??
          (a.status === 'NEEDS_PERMISSIONS'
            ? 'A permission is missing; reconnect it.'
            : 'Reconnect it to keep publishing.'),
        link: '/integrations',
        at: (a.lastCheckedAt ?? a.updatedAt).toISOString(),
      })),
    ];
    const sorted = items
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 50)
      .map((n) => ({ ...n, unread: new Date(n.at).getTime() > readAt }));
    return { items: sorted, unread: sorted.filter((n) => n.unread).length };
  }

  async markNotificationsRead(ownerId: string) {
    await this.prisma.user.update({
      where: { id: ownerId },
      data: { notificationsReadAt: new Date() },
    });
    return { unread: 0 };
  }

  /** Usage and estimated cost, attributable to project and job (P13-BE-03, AC-13.3). */
  async usage(ownerId: string, days: number) {
    const since = new Date(Date.now() - days * DAY);
    const where: Prisma.UsageEventWhereInput = { ownerId, createdAt: { gte: since } };
    const sum = { quantity: true, costUsd: true } as const;
    const [byKind, byProvider, byProject, events, recent] = await Promise.all([
      this.prisma.usageEvent.groupBy({
        by: ['kind', 'unit'],
        where,
        _sum: sum,
        _count: { _all: true },
      }),
      this.prisma.usageEvent.groupBy({
        by: ['provider', 'model', 'kind'],
        where,
        _sum: sum,
        _count: { _all: true },
      }),
      this.prisma.usageEvent.groupBy({
        by: ['projectId'],
        where,
        _sum: { costUsd: true },
        _count: { _all: true },
      }),
      this.prisma.usageEvent.findMany({
        where,
        select: { createdAt: true, costUsd: true },
      }),
      this.prisma.usageEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    const projectIds = byProject.map((p) => p.projectId).filter((x): x is string => !!x);
    const projects = await this.prisma.project.findMany({
      where: { ownerId, id: { in: projectIds } },
      select: { id: true, name: true },
    });
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const perDay = new Map<string, { events: number; costUsd: number }>();
    for (let d = days - 1; d >= 0; d--)
      perDay.set(new Date(Date.now() - d * DAY).toISOString().slice(0, 10), {
        events: 0,
        costUsd: 0,
      });
    for (const e of events) {
      const k = e.createdAt.toISOString().slice(0, 10);
      const row = perDay.get(k);
      if (row) {
        row.events += 1;
        row.costUsd += Number(e.costUsd ?? 0);
      }
    }
    const cost = (v: Prisma.Decimal | null) => round(Number(v ?? 0), 4);
    return {
      days,
      estimated: true,
      totalCostUsd: round(
        byKind.reduce((n, k) => n + Number(k._sum.costUsd ?? 0), 0),
        4,
      ),
      byKind: byKind.map((k) => ({
        kind: k.kind,
        unit: k.unit,
        quantity: round(k._sum.quantity ?? 0),
        events: k._count._all,
        costUsd: cost(k._sum.costUsd),
      })),
      byProvider: byProvider
        .map((p) => ({
          provider: p.provider,
          model: p.model,
          kind: p.kind,
          quantity: round(p._sum.quantity ?? 0),
          events: p._count._all,
          costUsd: cost(p._sum.costUsd),
        }))
        .sort((a, b) => b.costUsd - a.costUsd || b.events - a.events),
      byProject: byProject
        .map((p) => ({
          projectId: p.projectId,
          name: p.projectId ? (names.get(p.projectId) ?? 'Deleted project') : 'No project',
          events: p._count._all,
          costUsd: cost(p._sum.costUsd),
        }))
        .sort((a, b) => b.costUsd - a.costUsd || b.events - a.events),
      byDay: [...perDay.entries()].map(([date, v]) => ({
        date,
        events: v.events,
        costUsd: round(v.costUsd, 4),
      })),
      recent: recent.map((e) => ({
        id: e.id,
        kind: e.kind,
        provider: e.provider,
        model: e.model,
        quantity: e.quantity,
        unit: e.unit,
        costUsd: e.costUsd === null ? null : cost(e.costUsd),
        projectId: e.projectId,
        contentItemId: e.contentItemId,
        generationJobId: e.generationJobId,
        publishJobId: e.publishJobId,
        at: e.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Operations metrics (P13-BE-02): queue depth, job duration, provider failures, render and
   * publishing figures. Queue depth is shared infrastructure, so only counts are shown.
   */
  async metrics(ownerId: string, days: number) {
    const since = new Date(Date.now() - days * DAY);
    const names = Object.values(QUEUE_NAMES);
    const [counts, jobs, videos, posts] = await Promise.all([
      Promise.all(names.map(async (n) => ({ queue: n, counts: await this.queues.counts(n) }))),
      this.prisma.generationJob.findMany({
        where: { ownerId, createdAt: { gte: since } },
        select: {
          type: true,
          status: true,
          provider: true,
          startedAt: true,
          finishedAt: true,
          attempts: true,
        },
      }),
      this.prisma.video.findMany({
        where: { ownerId, createdAt: { gte: since } },
        select: {
          status: true,
          mode: true,
          durationSec: true,
          sizeBytes: true,
          createdAt: true,
          completedAt: true,
        },
      }),
      this.prisma.publishJob.groupBy({
        by: ['platform', 'status'],
        where: { ownerId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    const types = [...new Set(jobs.map((j) => j.type))].sort();
    const jobStats = types.map((type) => {
      const all = jobs.filter((j) => j.type === type);
      const durations = all
        .filter((j) => j.status === 'SUCCEEDED' && j.startedAt && j.finishedAt)
        .map((j) => ((j.finishedAt?.getTime() ?? 0) - (j.startedAt?.getTime() ?? 0)) / 1000)
        .sort((a, b) => a - b);
      return {
        type,
        label: jobLabel(type),
        total: all.length,
        succeeded: all.filter((j) => j.status === 'SUCCEEDED').length,
        failed: all.filter((j) => j.status === 'FAILED').length,
        cancelled: all.filter((j) => j.status === 'CANCELLED').length,
        active: all.filter((j) => j.status === 'QUEUED' || j.status === 'RUNNING').length,
        avgSec: durations.length
          ? round(durations.reduce((n, d) => n + d, 0) / durations.length, 1)
          : null,
        p95Sec: durations.length ? round(percentile(durations, 0.95), 1) : null,
      };
    });
    const failuresByProvider = new Map<string, number>();
    for (const j of jobs)
      if (j.status === 'FAILED') {
        const k = j.provider ?? 'unknown';
        failuresByProvider.set(k, (failuresByProvider.get(k) ?? 0) + 1);
      }
    const ready = videos.filter((v) => v.status === 'READY');
    const renderSecs = ready
      .filter((v) => v.completedAt)
      .map((v) => ((v.completedAt?.getTime() ?? 0) - v.createdAt.getTime()) / 1000)
      .sort((a, b) => a - b);
    return {
      days,
      queues: counts,
      jobs: jobStats,
      providerFailures: [...failuresByProvider.entries()].map(([provider, failed]) => ({
        provider,
        failed,
      })),
      renders: {
        total: videos.length,
        ready: ready.length,
        failed: videos.filter((v) => v.status === 'FAILED').length,
        active: videos.filter((v) => v.status === 'QUEUED' || v.status === 'RENDERING').length,
        avgRenderSec: renderSecs.length
          ? round(renderSecs.reduce((n, d) => n + d, 0) / renderSecs.length, 1)
          : null,
        p95RenderSec: renderSecs.length ? round(percentile(renderSecs, 0.95), 1) : null,
        avgVideoSec: ready.length
          ? round(ready.reduce((n, v) => n + (v.durationSec ?? 0), 0) / ready.length, 1)
          : null,
        totalBytes: ready.reduce((n, v) => n + (v.sizeBytes ?? 0), 0),
      },
      publishing: posts.map((p) => ({
        platform: p.platform,
        status: p.status,
        count: p._count._all,
      })),
    };
  }

  private envelope(original: unknown): QueueEnvelopeV1 | null {
    const r = queueEnvelopeV1Schema.safeParse(original);
    return r.success ? r.data : null;
  }

  /** The owner's dead letters (jobs that used up their retries), across all queues. */
  async deadLetters(ownerId: string) {
    const out = [];
    for (const queue of Object.values(QUEUE_NAMES)) {
      let letters;
      try {
        letters = await this.queues.deadLetters(queue);
      } catch {
        continue; // Redis unavailable: the queue table already shows it.
      }
      for (const d of letters) {
        const env = this.envelope(d.original);
        if (env?.ownerId !== ownerId) continue;
        out.push({
          queue,
          id: d.id,
          name: d.name,
          label: jobLabel(d.name),
          failedReason: d.failedReason,
          generationJobId: env.generationJobId ?? null,
          entityId: env.entityId,
          correlationId: env.correlationId,
          at: d.at.toISOString(),
        });
      }
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

  private async letter(ownerId: string, queue: QueueName, id: string) {
    const letters = await this.queues.deadLetters(queue, 1000);
    const d = letters.find((x) => x.id === id);
    const env = d ? this.envelope(d.original) : null;
    if (!d || env?.ownerId !== ownerId) throw notFound('Dead letter');
    return { d, env };
  }

  /**
   * Controlled retry (P13-BE-04): only a dead letter whose job is still marked failed, with a fresh
   * queue id so BullMQ does not drop it as a duplicate. Publishing has its own retry path (with the
   * approval and duplicate checks), so those are refused here.
   */
  async retryDeadLetter(ownerId: string, queue: QueueName, id: string) {
    const { d, env } = await this.letter(ownerId, queue, id);
    if (queue === QUEUE_NAMES.publishing)
      throw conflict(
        'USE_PUBLISH_RETRY',
        'Retry posts from the Publishing page, which re-checks the approval first',
      );
    if (!env.generationJobId)
      throw conflict('NOT_RETRYABLE', 'This job has no tracked record to retry');
    const job = await this.prisma.generationJob.findFirst({
      where: { id: env.generationJobId, ownerId },
    });
    if (!job) throw notFound('Job');
    if (job.status !== 'FAILED')
      throw conflict('NOT_RETRYABLE', `The job is ${job.status.toLowerCase()}, not failed`);
    const updated = await this.prisma.generationJob.updateMany({
      where: { id: job.id, ownerId, status: 'FAILED' },
      data: { status: 'QUEUED', error: null, progress: 0, finishedAt: null },
    });
    if (!updated.count) throw conflict('NOT_RETRYABLE', 'The job changed; reload and try again');
    const retryJobId = `${(d.originalJobId ?? `${d.name}__${job.id}`).replace(/:/g, '_')}__retry${String(Date.now())}`;
    try {
      await this.queues.enqueue(queue, d.name, env, { jobId: retryJobId });
    } catch (err) {
      await this.prisma.generationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: job.error },
      });
      throw err;
    }
    await this.queues.removeDeadLetter(queue, id);
    return { retried: true, generationJobId: job.id, jobId: retryJobId };
  }

  /** Drops a dead letter once it has been looked at. */
  async discardDeadLetter(ownerId: string, queue: QueueName, id: string) {
    await this.letter(ownerId, queue, id);
    await this.queues.removeDeadLetter(queue, id);
  }
}
