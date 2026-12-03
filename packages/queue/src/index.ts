import { Queue, Worker, type Job, type JobsOptions, type Processor } from 'bullmq';
import IORedis from 'ioredis';
import type { ClassifyPayload, PublishPayload, RenderPayload, ResearchPayload, ScriptPayload, VerifyPayload } from '@avs/shared-types';

export const QUEUES = {
  CONTENT: 'content',
  VERIFICATION: 'verification',
  VIDEO: 'video',
  PUBLISHING: 'publishing',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Job names per queue, with their versioned payloads. */
export interface JobMap {
  classify: ClassifyPayload;
  research: ResearchPayload;
  script: ScriptPayload;
  verify: VerifyPayload;
  render: RenderPayload;
  publish: PublishPayload;
}
export type JobName = keyof JobMap;

export const JOB_QUEUE: Record<JobName, QueueName> = {
  classify: QUEUES.CONTENT,
  research: QUEUES.CONTENT,
  script: QUEUES.CONTENT,
  verify: QUEUES.VERIFICATION,
  render: QUEUES.VIDEO,
  publish: QUEUES.PUBLISHING,
};

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 3600 },
  removeOnFail: false, // keep failures as a dead-letter record
};

export function createRedis(url: string) {
  return new IORedis(url, { maxRetriesPerRequest: null });
}

export class QueueClient {
  private queues = new Map<QueueName, Queue>();
  constructor(readonly connection: IORedis) {}

  private queue(name: QueueName) {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection, defaultJobOptions: DEFAULT_JOB_OPTIONS });
      this.queues.set(name, q);
    }
    return q;
  }

  /** jobId doubles as BullMQ id → enqueueing the same job twice is idempotent. */
  async enqueue<N extends JobName>(name: N, payload: JobMap[N], opts: JobsOptions = {}) {
    return this.queue(JOB_QUEUE[name]).add(name, payload, { jobId: payload.jobId, ...opts });
  }

  async close() {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}

export function createWorker(queue: QueueName, processor: Processor, connection: IORedis, concurrency: number) {
  const worker = new Worker(queue, processor, { connection, concurrency });
  const shutdown = async () => {
    await worker.close();
    await connection.quit();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return worker;
}

export type { Job };
