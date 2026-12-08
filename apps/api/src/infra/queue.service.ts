import { HttpStatus, Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Logger } from '@uvs/logger';
import { createQueue, jobIdFor, type Queue, type QueueName, redisConnection } from '@uvs/queue';
import type { QueueEnvelopeV1 } from '@uvs/validation';
import { AppError } from '../common/errors.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { LOGGER } from './tokens.js';

const ENQUEUE_TIMEOUT_MS = 5_000;

/** Producer side of the BullMQ queues. Payloads are validated envelopes and never hold secrets. */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly queues = new Map<QueueName, Queue>();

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

  /** Idempotent enqueue (job id derived from the generation job). Fails fast if Redis is down. */
  async enqueue(
    name: QueueName,
    jobName: string,
    payload: QueueEnvelopeV1,
    opts: { jobId?: string; delayMs?: number } = {},
  ): Promise<string> {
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
    await Promise.allSettled([...this.queues.values()].map((q) => q.close()));
  }
}
