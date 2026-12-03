import type { PrismaClient } from '@prisma/client';

export class JobCancelledError extends Error {
  constructor() {
    super('Job was cancelled');
  }
}

export interface JobContext {
  jobId: string;
  /** Update progress (0–100) and message; throws if the job was cancelled. */
  progress(pct: number, message?: string): Promise<void>;
  /** Record provider usage/cost attributable to this job and project (Phase 13). */
  usage(e: {
    provider: string;
    model?: string;
    operation: string;
    units?: number;
    unitType?: string;
    costUsd?: number;
    latencyMs?: number;
    success?: boolean;
    projectId?: string | null;
  }): Promise<void>;
}

/**
 * Wraps a worker handler with GenerationJob bookkeeping: RUNNING → COMPLETED/FAILED,
 * attempt counting, cooperative cancellation and a safe (non-secret) error message.
 */
export async function trackJob<T>(db: PrismaClient, jobId: string, ownerId: string, fn: (ctx: JobContext) => Promise<T>): Promise<T | undefined> {
  const job = await db.generationJob.findUnique({ where: { id: jobId } });
  if (!job || job.status === 'CANCELLED') return undefined;
  await db.generationJob.update({ where: { id: jobId }, data: { status: 'RUNNING', attempts: { increment: 1 }, error: null } });

  const ctx: JobContext = {
    jobId,
    async progress(pct, message) {
      const cur = await db.generationJob.findUnique({ where: { id: jobId }, select: { status: true } });
      if (cur?.status === 'CANCELLED') throw new JobCancelledError();
      await db.generationJob.update({ where: { id: jobId }, data: { progress: Math.round(pct), message } });
    },
    async usage(e) {
      await db.usageEvent.create({
        data: {
          ownerId,
          jobId,
          projectId: e.projectId ?? null,
          provider: e.provider,
          model: e.model,
          operation: e.operation,
          units: e.units ?? 1,
          unitType: e.unitType ?? 'request',
          costUsd: e.costUsd ?? 0,
          latencyMs: e.latencyMs,
          success: e.success ?? true,
        },
      });
      if (e.costUsd) await db.generationJob.update({ where: { id: jobId }, data: { costUsd: { increment: e.costUsd } } });
    },
  };

  try {
    const result = await fn(ctx);
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'COMPLETED', progress: 100 } });
    return result;
  } catch (e) {
    if (e instanceof JobCancelledError) return undefined;
    const message = e instanceof Error ? e.message.slice(0, 500) : 'Unknown error';
    await db.generationJob.update({ where: { id: jobId }, data: { status: 'FAILED', error: message } });
    throw e; // let BullMQ apply retry/backoff and dead-lettering
  }
}

/** Time a provider call and report usage either way. */
export async function timed<T>(ctx: JobContext, meta: Parameters<JobContext['usage']>[0], call: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    const r = await call();
    await ctx.usage({ ...meta, latencyMs: Date.now() - start });
    return r;
  } catch (e) {
    await ctx.usage({ ...meta, latencyMs: Date.now() - start, success: false, costUsd: 0 });
    throw e;
  }
}
