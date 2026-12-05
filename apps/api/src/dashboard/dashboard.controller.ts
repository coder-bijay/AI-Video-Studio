import { Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { QUEUES, type QueueName } from '@avs/queue';
import { Queue } from 'bullmq';
import { CurrentUser, Db, Public, Queues, type AuthUser } from '../common/common';

@Controller()
export class DashboardController {
  constructor(
    private readonly db: Db,
    private readonly queues: Queues,
  ) {}

  /* ------------------------------ Phase 13 ------------------------------ */

  @Get('dashboard')
  async summary(@CurrentUser() u: AuthUser) {
    const db = this.db.client;
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [projects, recentItems, pendingVerification, pendingApproval, jobs, failedJobs, publishing, usage, stages] = await Promise.all([
      db.project.findMany({
        where: { ownerId: u.id, status: 'ACTIVE' },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        include: { _count: { select: { contentItems: true } } },
      }),
      db.contentItem.findMany({
        where: { project: { ownerId: u.id } },
        orderBy: { updatedAt: 'desc' },
        take: 8,
        include: { project: { select: { name: true } } },
      }),
      db.factClaim.count({
        where: { report: { contentItem: { project: { ownerId: u.id } }, status: { not: 'FINALIZED' } }, status: 'NEEDS_HUMAN_REVIEW', removed: false },
      }),
      db.video.count({ where: { scriptVersion: { script: { contentItem: { project: { ownerId: u.id } } } }, renderStatus: 'READY', approvals: { none: {} } } }),
      db.generationJob.groupBy({ by: ['status'], where: { ownerId: u.id, createdAt: { gte: since } }, _count: true }),
      db.generationJob.findMany({ where: { ownerId: u.id, status: 'FAILED' }, orderBy: { updatedAt: 'desc' }, take: 5 }),
      db.publishJob.groupBy({ by: ['status'], where: { socialAccount: { ownerId: u.id } }, _count: true }),
      db.usageEvent.aggregate({ where: { ownerId: u.id, createdAt: { gte: since } }, _sum: { costUsd: true }, _count: true }),
      // Videos per stage, owner-scoped: the same numbers the library filters show.
      db.contentItem.groupBy({ by: ['status'], where: { project: { ownerId: u.id } }, _count: true }),
    ]);
    return {
      projects,
      recentItems,
      pending: { verification: pendingVerification, approval: pendingApproval },
      stages: Object.fromEntries(stages.map((g) => [g.status, g._count])) as Record<string, number>,
      jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count])),
      failedJobs,
      publishing: Object.fromEntries(publishing.map((p) => [p.status, p._count])),
      usage30d: { costUsd: usage._sum.costUsd ?? 0, events: usage._count },
    };
  }

  /** Notifications derived from job failures, pending reviews and publish results. */
  @Get('notifications')
  async notifications(@CurrentUser() u: AuthUser) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [failed, published, review] = await Promise.all([
      this.db.client.generationJob.findMany({
        where: { ownerId: u.id, status: 'FAILED', updatedAt: { gte: since } },
        take: 20,
        orderBy: { updatedAt: 'desc' },
      }),
      this.db.client.publishJob.findMany({
        where: { socialAccount: { ownerId: u.id }, status: { in: ['PUBLISHED', 'FAILED'] }, updatedAt: { gte: since } },
        take: 20,
        orderBy: { updatedAt: 'desc' },
      }),
      this.db.client.video.findMany({
        where: { scriptVersion: { script: { contentItem: { project: { ownerId: u.id } } } }, renderStatus: 'READY', approvals: { none: {} } },
        take: 20,
      }),
    ]);
    return [
      ...failed.map((j) => ({ kind: 'job_failed', at: j.updatedAt, text: `${j.type} job failed: ${j.error ?? 'unknown error'}`, link: `/jobs/${j.id}` })),
      ...published.map((p) => ({
        kind: p.status === 'PUBLISHED' ? 'published' : 'publish_failed',
        at: p.updatedAt,
        text: `${p.platform}: ${p.status.toLowerCase()} “${p.title}”`,
        link: `/publishing`,
      })),
      ...review.map((v) => ({ kind: 'review_needed', at: v.updatedAt, text: `Video revision ${v.revision} is ready for review`, link: `/videos/${v.id}` })),
    ].sort((a, b) => +b.at - +a.at);
  }

  /** Usage and estimated cost attributable to project and job. */
  @Get('usage')
  async usage(@CurrentUser() u: AuthUser, @Query('days') days = '30') {
    const since = new Date(Date.now() - Math.min(365, Number(days) || 30) * 86_400_000);
    const [byProvider, byProject] = await Promise.all([
      this.db.client.usageEvent.groupBy({
        by: ['provider', 'operation'],
        where: { ownerId: u.id, createdAt: { gte: since } },
        _sum: { costUsd: true, units: true },
        _avg: { latencyMs: true },
        _count: true,
      }),
      this.db.client.usageEvent.groupBy({ by: ['projectId'], where: { ownerId: u.id, createdAt: { gte: since } }, _sum: { costUsd: true }, _count: true }),
    ]);
    return { byProvider, byProject };
  }

  /** Queue depth, failures (dead letters) and job durations. */
  @Get('ops/queues')
  async queueMetrics() {
    const conn = this.queues.client.connection;
    return Promise.all(
      Object.values(QUEUES).map(async (name) => {
        const q = new Queue(name, { connection: conn });
        try {
          return { name, counts: await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed') };
        } finally {
          await q.close();
        }
      }),
    );
  }

  @Get('ops/dead-letters')
  async deadLetters(@Query('queue') queue: QueueName = QUEUES.CONTENT) {
    if (!Object.values(QUEUES).includes(queue)) throw new NotFoundException('Unknown queue');
    const conn = this.queues.client.connection;
    const q = new Queue(queue, { connection: conn });
    try {
      const failed = await q.getFailed(0, 49);
      // Payloads contain ids only (never credentials), so they are safe to show.
      return failed.map((j) => ({
        id: j.id,
        name: j.name,
        attempts: j.attemptsMade,
        failedReason: j.failedReason,
        data: j.data as unknown,
        finishedOn: j.finishedOn,
      }));
    } finally {
      await q.close();
    }
  }

  @Post('ops/dead-letters/:queue/:id/retry')
  async retryDead(@CurrentUser() u: AuthUser, @Param('queue') queue: QueueName, @Param('id') id: string) {
    const job = await this.db.client.generationJob.findFirst({ where: { id, ownerId: u.id } });
    if (!job) throw new NotFoundException('Job not found');
    const conn = this.queues.client.connection;
    const q = new Queue(queue, { connection: conn });
    try {
      const bj = await q.getJob(id);
      if (!bj) throw new NotFoundException('Queue job not found');
      await bj.retry();
      await this.db.client.generationJob.update({ where: { id }, data: { status: 'QUEUED', error: null } });
      return { ok: true };
    } finally {
      await q.close();
    }
  }

  /* ---------------------------- Health (§11) ---------------------------- */

  @Public()
  @Get('health')
  health() {
    return { status: 'ok', service: 'api', time: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready() {
    const checks: Record<string, boolean> = {};
    try {
      await this.db.client.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch {
      checks.database = false;
    }
    try {
      checks.redis = (await this.queues.client.connection.ping()) === 'PONG';
    } catch {
      checks.redis = false;
    }
    return { ready: Object.values(checks).every(Boolean), checks };
  }
}
