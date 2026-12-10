import { HttpStatus, Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Logger } from '@uvs/logger';
import {
  createDeadLetterQueue,
  createQueue,
  jobIdFor,
  QUEUE_NAMES,
  type Queue,
  type QueueName,
  redisConnection,
} from '@uvs/queue';
import type { QueueEnvelopeV1 } from '@uvs/validation';
import { AppError } from '../common/errors.js';
import {
  aiConfigured,
  API_CONFIG,
  type ApiConfig,
  storageConfigured,
} from '../config/app-config.js';
import { LOGGER } from './tokens.js';

const ENQUEUE_TIMEOUT_MS = 5_000;

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  deadLetters: number;
}

export interface DeadLetter {
  id: string;
  name: string;
  original: unknown;
  failedReason: string;
  originalJobId: string | null;
  at: Date;
}

/** Producer side of the BullMQ queues. Payloads are validated envelopes and never hold secrets. */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly queues = new Map<QueueName, Queue>();
  private readonly dlqs = new Map<QueueName, Queue>();

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  queue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = createQueue(name, redisConnection(this.config.REDIS_URL));
      q.on('error', (err) => {
        this.logger.warn({ err: err.message, queue: name }, 'queue connection error');
      });
      this.queues.set(name, q);
    }
    return q;
  }

  /**
   * Why a queue's worker cannot run yet (a missing key), or null. The worker is left off at
   * start-up in that case, so a job would wait forever: refuse it with a clear message instead.
   */
  notReady(name: QueueName): string | null {
    if (name === QUEUE_NAMES.content && !aiConfigured(this.config))
      return 'AI is not set up yet: add GEMINI_API_KEY (free), OPENAI_API_KEY or ANTHROPIC_API_KEY, then redeploy';
    if (
      (name === QUEUE_NAMES.video ||
        name === QUEUE_NAMES.render ||
        name === QUEUE_NAMES.publishing) &&
      !storageConfigured(this.config)
    )
      return 'File storage is not set up yet: add the S3_* settings, then redeploy';
    return null;
  }

  /** Idempotent enqueue (job id derived from the generation job). Fails fast if Redis is down. */
  async enqueue(
    name: QueueName,
    jobName: string,
    payload: QueueEnvelopeV1,
    opts: { jobId?: string; delayMs?: number } = {},
  ): Promise<string> {
    const missing = this.notReady(name);
    if (missing)
      throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'FEATURE_NOT_CONFIGURED', missing);
    const jobId = opts.jobId ?? jobIdFor(jobName, payload);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.queue(name).add(jobName, payload, {
          jobId,
          ...(opts.delayMs && opts.delayMs > 0 ? { delay: Math.round(opts.delayMs) } : {}),
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('enqueue timed out'));
          }, ENQUEUE_TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      this.logger.error({ reason: (err as Error).message, queue: name, jobName }, 'enqueue failed');
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'QUEUE_UNAVAILABLE',
        'Background processing is unavailable. Try again shortly.',
      );
    } finally {
      clearTimeout(timer);
    }
    return jobId;
  }

  /**
   * The generation-job ids every queue still holds (waiting, delayed, running), for the lost-step
   * sweep. Null when Redis cannot be read: then nothing is treated as lost.
   */
  async heldGenerationJobIds(): Promise<Set<string> | null> {
    try {
      const held = new Set<string>();
      for (const name of Object.values(QUEUE_NAMES)) {
        const jobs = await this.queue(name).getJobs(
          ['waiting', 'active', 'delayed', 'prioritized', 'waiting-children'],
          0,
          5000,
        );
        for (const j of jobs) {
          const id = (j.data as { generationJobId?: unknown } | undefined)?.generationJobId;
          if (typeof id === 'string') held.add(id);
        }
      }
      return held;
    } catch (err) {
      this.logger.warn({ reason: (err as Error).message }, 'could not list queued jobs');
      return null;
    }
  }

  /** Removes a waiting or delayed job (cancel). Returns false when it is already running or gone. */
  async remove(name: QueueName, jobId: string): Promise<boolean> {
    try {
      const job = await this.queue(name).getJob(jobId);
      if (!job) return false;
      if (await job.isActive()) return false;
      await job.remove();
      return true;
    } catch (err) {
      this.logger.warn({ reason: (err as Error).message, queue: name, jobId }, 'remove failed');
      return false;
    }
  }

  async onApplicationShutdown() {
    await Promise.allSettled(
      [...this.queues.values(), ...this.dlqs.values()].map((q) => q.close()),
    );
  }

  private dlq(name: QueueName): Queue {
    let q = this.dlqs.get(name);
    if (!q) {
      q = createDeadLetterQueue(name, redisConnection(this.config.REDIS_URL));
      q.on('error', (err) => {
        this.logger.warn({ err: err.message, queue: name }, 'dead-letter queue error');
      });
      this.dlqs.set(name, q);
    }
    return q;
  }

  /** Job counts by state for a queue and its dead-letter queue (P13-BE-02). Null when Redis is down. */
  async counts(name: QueueName): Promise<QueueCounts | null> {
    try {
      const [c, d] = await Promise.all([
        this.queue(name).getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
        this.dlq(name).getJobCounts('waiting'),
      ]);
      return {
        waiting: c.waiting ?? 0,
        active: c.active ?? 0,
        delayed: c.delayed ?? 0,
        failed: c.failed ?? 0,
        completed: c.completed ?? 0,
        deadLetters: d.waiting ?? 0,
      };
    } catch (err) {
      this.logger.warn({ reason: (err as Error).message, queue: name }, 'queue counts failed');
      return null;
    }
  }

  /** Dead letters (jobs that used up their retries), newest first, up to `limit`. */
  async deadLetters(name: QueueName, limit = 200): Promise<DeadLetter[]> {
    const jobs = await this.dlq(name).getJobs(['waiting'], 0, limit - 1, false);
    return jobs.map((j) => {
      const d = j.data as { original?: unknown; failedReason?: string; jobId?: string };
      return {
        id: j.id ?? '',
        name: j.name,
        original: d.original,
        failedReason: d.failedReason ?? '',
        originalJobId: d.jobId ?? null,
        at: new Date(j.timestamp),
      };
    });
  }

  async removeDeadLetter(name: QueueName, id: string): Promise<void> {
    const job = await this.dlq(name).getJob(id);
    await job?.remove();
  }
}
