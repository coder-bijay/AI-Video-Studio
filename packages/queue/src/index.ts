import {
  Queue,
  UnrecoverableError,
  Worker,
  type ConnectionOptions,
  type JobsOptions,
  type Processor,
  type WorkerOptions,
} from 'bullmq';
import { queueEnvelopeV1Schema, type QueueEnvelopeV1 } from '@uvs/validation';

/** One queue per independently deployable worker (PRD §10.1). */
export const QUEUE_NAMES = {
  content: 'content',
  verification: 'verification',
  video: 'video',
  /**
   * Renders have their own queue (fair queue, P23-09): a long render never holds up the short
   * steps (media, reference analysis) on the video queue. The video worker runs both.
   */
  render: 'render',
  publishing: 'publishing',
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export { UnrecoverableError };
export type { Job, Queue } from 'bullmq';

export const deadLetterQueueName = (q: QueueName) => `${q}-dlq` as const;

/** Bounded retries with exponential backoff (PRD §16). */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: { age: 30 * 24 * 3600 },
};

export function redisConnection(redisUrl: string): ConnectionOptions {
  const u = new URL(redisUrl);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    tls: u.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

export function createQueue(name: QueueName, connection: ConnectionOptions): Queue {
  return new Queue(name, { connection, defaultJobOptions: DEFAULT_JOB_OPTIONS });
}

/** Read side of a dead-letter queue, for inspection and controlled retry (P13-BE-04). */
export function createDeadLetterQueue(name: QueueName, connection: ConnectionOptions): Queue {
  return new Queue(deadLetterQueueName(name), { connection });
}

/**
 * Stable job id derived from the envelope so a repeated enqueue of the same logical work
 * is de-duplicated by BullMQ (idempotent enqueue). BullMQ rejects custom ids containing ":".
 */
export function jobIdFor(
  jobName: string,
  env: Pick<QueueEnvelopeV1, 'entityId' | 'generationJobId'>,
): string {
  return `${jobName}__${env.generationJobId ?? env.entityId}`.replace(/:/g, '_');
}

/** Fails the job immediately, skipping remaining retry attempts. */
export class InvalidPayloadError extends UnrecoverableError {
  override name = 'InvalidPayloadError';
}

export interface CreateWorkerOptions {
  connection: ConnectionOptions;
  concurrency?: number;
  /** Called after the final failed attempt, after the job is copied to the dead-letter queue. */
  onDeadLetter?: (jobId: string | undefined, error: Error, data: unknown) => void;
}

/**
 * Create a worker that validates the versioned envelope before processing and copies
 * terminally failed jobs to `<queue>-dlq` for inspection and controlled retry.
 */
export function createWorker<T extends QueueEnvelopeV1>(
  name: QueueName,
  processor: Processor<T>,
  { connection, concurrency = 1, onDeadLetter }: CreateWorkerOptions,
): { worker: Worker<T>; dlq: Queue } {
  const dlq = new Queue(deadLetterQueueName(name), { connection });
  const guarded: Processor<T> = async (job, token, signal) => {
    const parsed = queueEnvelopeV1Schema.safeParse(job.data);
    if (!parsed.success) {
      throw new InvalidPayloadError(`Invalid payload for ${name}:${job.name}`);
    }
    return (await processor(job, token, signal)) as unknown;
  };
  // A job whose worker dies (killed, out of memory) is picked up again; it is set aside only after
  // its worker died twice more, not on the second death (BullMQ's default is 1).
  const opts: WorkerOptions = { connection, concurrency, maxStalledCount: 2 };
  const worker = new Worker<T>(name, guarded, opts);
  worker.on('failed', (job, err) => {
    if (!job) return;
    const final = job.attemptsMade >= (job.opts.attempts ?? 1) || err instanceof UnrecoverableError;
    if (!final) return;
    void dlq
      .add(
        job.name,
        { original: job.data, failedReason: err.message, queue: name, jobId: job.id },
        { removeOnComplete: false },
      )
      .then(() => onDeadLetter?.(job.id, err, job.data));
  });
  return { worker, dlq };
}

/** Close workers then queues; lets in-flight jobs finish (graceful shutdown, PRD §16). */
export async function closeAll(...closables: { close: () => Promise<void> }[]): Promise<void> {
  await Promise.allSettled(closables.map((c) => c.close()));
}
export * from './runtime.js';
