/**
 * Phase 13 — Prometheus metrics. One scrape target (the API) covers every worker:
 * request metrics are in-process, queue depth is read live from BullMQ, and job /
 * provider / render / publish metrics are aggregated from the database the workers write.
 */
import type { NextFunction, Request, Response } from 'express';
import { MetricsRegistry, type Family } from '@avs/logger';
import type { PrismaClient } from '@avs/database';
import { QUEUES } from '@avs/queue';
import { Queue, type ConnectionOptions } from 'bullmq';

export const registry = new MetricsRegistry();

const httpRequests = registry.counter('avs_http_requests_total', 'HTTP requests handled by the API');
const httpDuration = registry.histogram('avs_http_request_duration_seconds', 'HTTP request latency');

/** Route template, never the raw path, so ids do not explode label cardinality. */
export function routeLabel(req: Request): string {
  const route = (req as Request & { route?: { path?: unknown } }).route;
  return typeof route?.path === 'string' ? `${req.baseUrl}${route.path}` : 'unmatched';
}

export function httpMetrics(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const labels = { method: req.method, route: routeLabel(req), status: String(res.statusCode) };
    httpRequests.inc(labels);
    httpDuration.observe(labels, Number(process.hrtime.bigint() - start) / 1e9);
  });
  next();
}

/** Caches a collector so frequent scrapes cannot hammer Redis or Postgres. */
export function cached(ttlMs: number, fn: () => Promise<Family[]>, now = () => Date.now()) {
  let last: { at: number; value: Family[] } | null = null;
  return async () => {
    if (last && now() - last.at < ttlMs) return last.value;
    const value = await fn();
    last = { at: now(), value };
    return value;
  };
}

export function queueCollector(connection: ConnectionOptions) {
  return async (): Promise<Family[]> => {
    const states = ['waiting', 'active', 'delayed', 'failed', 'completed'] as const;
    const samples = await Promise.all(
      Object.values(QUEUES).map(async (name) => {
        const q = new Queue(name, { connection });
        try {
          const counts = await q.getJobCounts(...states);
          return states.map((state) => ({ labels: { queue: name, state }, value: counts[state] ?? 0 }));
        } finally {
          await q.close();
        }
      }),
    );
    return [{ name: 'avs_queue_jobs', help: 'Jobs in each BullMQ queue by state (failed = dead letters)', type: 'gauge', samples: samples.flat() }];
  };
}

interface JobRow {
  type: string;
  status: string;
  jobs: bigint | number;
  seconds: number | null;
}

export function databaseCollector(db: PrismaClient) {
  return async (): Promise<Family[]> => {
    const [jobs, usage, videos, publishes] = await Promise.all([
      db.$queryRaw<JobRow[]>`
        SELECT "type"::text AS type, "status"::text AS status, COUNT(*) AS jobs,
               SUM(EXTRACT(EPOCH FROM ("updatedAt" - "createdAt")))::float8 AS seconds
        FROM "GenerationJob" GROUP BY "type", "status"`,
      db.usageEvent.groupBy({ by: ['provider', 'operation', 'success'], _count: { _all: true }, _sum: { latencyMs: true, costUsd: true } }),
      db.video.groupBy({ by: ['renderStatus'], _count: { _all: true } }),
      db.publishJob.groupBy({ by: ['platform', 'status'], _count: { _all: true } }),
    ]);
    const finished = jobs.filter((j) => j.status === 'COMPLETED' || j.status === 'FAILED');
    const providerLabels = (u: (typeof usage)[number]) => ({ provider: u.provider, operation: u.operation, success: String(u.success) });
    return [
      {
        name: 'avs_jobs',
        help: 'Generation jobs by type and status',
        type: 'gauge',
        samples: jobs.map((j) => ({ labels: { type: j.type, status: j.status }, value: Number(j.jobs) })),
      },
      {
        name: 'avs_job_duration_seconds_sum',
        help: 'Total wall time (queued to finished) of finished jobs',
        type: 'gauge',
        samples: finished.map((j) => ({ labels: { type: j.type, status: j.status }, value: j.seconds ?? 0 })),
      },
      {
        name: 'avs_job_duration_seconds_count',
        help: 'Finished jobs included in avs_job_duration_seconds_sum',
        type: 'gauge',
        samples: finished.map((j) => ({ labels: { type: j.type, status: j.status }, value: Number(j.jobs) })),
      },
      {
        name: 'avs_provider_calls_total',
        help: 'AI / platform provider calls',
        type: 'counter',
        samples: usage.map((u) => ({ labels: providerLabels(u), value: u._count._all })),
      },
      {
        name: 'avs_provider_latency_seconds_total',
        help: 'Summed provider call latency',
        type: 'counter',
        samples: usage.map((u) => ({ labels: providerLabels(u), value: (u._sum.latencyMs ?? 0) / 1000 })),
      },
      {
        name: 'avs_provider_cost_usd_total',
        help: 'Estimated provider cost in USD',
        type: 'counter',
        samples: usage.map((u) => ({ labels: providerLabels(u), value: u._sum.costUsd ?? 0 })),
      },
      {
        name: 'avs_videos',
        help: 'Video revisions by render status',
        type: 'gauge',
        samples: videos.map((v) => ({ labels: { render_status: v.renderStatus }, value: v._count._all })),
      },
      {
        name: 'avs_publish_jobs',
        help: 'Publish jobs by platform and status',
        type: 'gauge',
        samples: publishes.map((p) => ({ labels: { platform: p.platform, status: p.status }, value: p._count._all })),
      },
    ];
  };
}
