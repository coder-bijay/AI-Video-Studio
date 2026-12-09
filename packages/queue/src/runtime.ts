import { createServer, type Server } from 'node:http';
import type { Logger } from '@uvs/logger';
import type { Processor } from 'bullmq';
import type { QueueEnvelopeV1 } from '@uvs/validation';
import {
  closeAll,
  createWorker,
  type QueueName,
  redisConnection,
  UnrecoverableError,
} from './index.js';

export type JobHandler<T extends QueueEnvelopeV1 = QueueEnvelopeV1> = Processor<T>;

export interface WorkerRuntimeOptions {
  queue: QueueName;
  redisUrl: string;
  concurrency: number;
  logger: Logger;
  /** Handlers keyed by job name. Unknown job names fail without retry. */
  handlers: Record<string, JobHandler>;
  healthPort?: number | undefined;
  /**
   * Called once a job has used up its retries (or was refused outright), after it is copied to the
   * dead-letter queue. Workers use it to mark the tracked record failed, so nothing is left
   * looking "queued" forever.
   */
  onDeadLetter?: (data: unknown, err: Error) => Promise<void>;
}

export interface WorkerRuntime {
  stop(): Promise<void>;
  healthServer?: Server;
}

/**
 * Standard worker process: one BullMQ worker, job routing by name, optional HTTP health
 * endpoint, and graceful shutdown on SIGTERM/SIGINT (in-flight jobs finish first).
 */
export function startWorkerRuntime(opts: WorkerRuntimeOptions): WorkerRuntime {
  const { logger } = opts;
  const connection = redisConnection(opts.redisUrl);
  const processor: Processor<QueueEnvelopeV1> = async (job, token, signal) => {
    const handler = opts.handlers[job.name];
    const log = logger.child({
      jobId: job.id,
      jobName: job.name,
      correlationId: job.data.correlationId,
    });
    if (!handler) {
      throw new UnrecoverableError(`No handler for job "${job.name}" on queue "${opts.queue}"`);
    }
    log.info('job started');
    const started = Date.now();
    try {
      const result: unknown = await handler(job, token, signal);
      log.info({ durationMs: Date.now() - started }, 'job completed');
      return result;
    } catch (err) {
      log.error(
        { err, durationMs: Date.now() - started, attempt: job.attemptsMade + 1 },
        'job failed',
      );
      throw err;
    }
  };

  const { worker, dlq } = createWorker(opts.queue, processor, {
    connection,
    concurrency: opts.concurrency,
    onDeadLetter: (jobId, err, data) => {
      logger.error({ jobId, err: err.message }, 'job moved to dead-letter queue');
      opts.onDeadLetter?.(data, err).catch((e: unknown) => {
        logger.error({ jobId, err: (e as Error).message }, 'could not mark the dead job failed');
      });
    },
  });
  worker.on('error', (err) => {
    logger.error({ err }, 'worker error');
  });

  let healthServer: Server | undefined;
  if (opts.healthPort) {
    healthServer = createServer((req, res) => {
      const ok = req.url === '/health' || (req.url === '/health/ready' && worker.isRunning());
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: ok ? 'ok' : 'unavailable', queue: opts.queue }));
    }).listen(opts.healthPort);
  }

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    logger.info('shutting down worker');
    await closeAll(worker, dlq);
    await new Promise<void>((resolve) => {
      if (healthServer)
        healthServer.close(() => {
          resolve();
        });
      else resolve();
    });
    logger.info('worker stopped');
  };
  // Several workers can share one process (the free-plan container): exit only once every
  // one of them has finished its jobs. The count lives on globalThis because each worker
  // bundles its own copy of this package.
  const shared = globalThis as { __uvsRunningWorkers?: number };
  shared.__uvsRunningWorkers = (shared.__uvsRunningWorkers ?? 0) + 1;
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => {
      void stop().then(() => {
        shared.__uvsRunningWorkers = (shared.__uvsRunningWorkers ?? 1) - 1;
        if (shared.__uvsRunningWorkers <= 0) process.exit(0);
      });
    });
  }
  logger.info({ queue: opts.queue, concurrency: opts.concurrency }, 'worker started');
  return { stop, ...(healthServer ? { healthServer } : {}) };
}

/**
 * Marks a stored job error as temporary: the job ran out of tries on a failure that usually
 * passes (a busy, rate-limited or unreachable provider). Autopilot tries such steps again later.
 */
export const TEMPORARY_MARK = ' (temporary)';
export const markTemporary = (message: string) =>
  message.endsWith(TEMPORARY_MARK) ? message : `${message}${TEMPORARY_MARK}`;
export const isTemporary = (error: string | null | undefined) => !!error?.endsWith(TEMPORARY_MARK);
