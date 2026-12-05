import { randomUUID } from 'node:crypto';
import { Queue, UnrecoverableError, Worker, type Job, type JobsOptions, type Processor } from 'bullmq';

/** Throw for failures a retry cannot fix (bad input, gone upstream): BullMQ fails the job at once. */
export { UnrecoverableError };
import IORedis from 'ioredis';
import { producerSpan, tracedProcessor } from './tracing';
import type {
  AccountDeletionPayload,
  AssetScanPayload,
  AutopilotPayload,
  ClassifyPayload,
  ImportAssetPayload,
  ProducePayload,
  PublishPayload,
  RenderPayload,
  ResearchPayload,
  ScriptPayload,
  VerifyPayload,
} from '@avs/shared-types';

export const QUEUES = {
  CONTENT: 'content',
  VERIFICATION: 'verification',
  VIDEO: 'video',
  PUBLISHING: 'publishing',
  /** Housekeeping (retention sweep). Not user-facing; no GenerationJob rows. */
  MAINTENANCE: 'maintenance',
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
  'import-asset': ImportAssetPayload;
  autopilot: AutopilotPayload;
  produce: ProducePayload;
}
export type JobName = keyof JobMap;

/** Maintenance job names (no GenerationJob rows). */
export const RETENTION_JOB = 'retention';
export const ACCOUNT_DELETION_JOB = 'account-deletion';
export const ASSET_SCAN_JOB = 'asset-scan';

export const JOB_QUEUE: Record<JobName, QueueName> = {
  classify: QUEUES.CONTENT,
  research: QUEUES.CONTENT,
  script: QUEUES.CONTENT,
  verify: QUEUES.VERIFICATION,
  render: QUEUES.VIDEO,
  publish: QUEUES.PUBLISHING,
  'import-asset': QUEUES.VIDEO,
  autopilot: QUEUES.CONTENT,
  produce: QUEUES.VIDEO,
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

  /** One deletion job per account: re-requesting while it is queued is a no-op. */
  async enqueueAccountDeletion(payload: AccountDeletionPayload) {
    return producerSpan(QUEUES.MAINTENANCE, ACCOUNT_DELETION_JOB, payload, (p) =>
      this.queue(QUEUES.MAINTENANCE).add(ACCOUNT_DELETION_JOB, p, {
        jobId: `account-deletion-${payload.userId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: false,
      }),
    );
  }

  /** One scan per asset; retried with backoff while the scanner is unreachable. */
  async enqueueAssetScan(payload: AssetScanPayload) {
    return producerSpan(QUEUES.MAINTENANCE, ASSET_SCAN_JOB, payload, (p) =>
      this.queue(QUEUES.MAINTENANCE).add(ASSET_SCAN_JOB, p, {
        jobId: `asset-scan-${payload.assetId}`,
        attempts: 6,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: false,
      }),
    );
  }

  /** jobId doubles as BullMQ id → enqueueing the same job twice is idempotent. */
  async enqueue<N extends JobName>(name: N, payload: JobMap[N], opts: JobsOptions = {}) {
    return producerSpan(JOB_QUEUE[name], name, payload, (p) => this.queue(JOB_QUEUE[name]).add(name, p, { jobId: payload.jobId, ...opts }));
  }

  async close() {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}

const running: { worker: Worker; connection: IORedis }[] = [];
let shutdownInstalled = false;

/** Graceful shutdown waits for every worker in the process (active jobs finish) before exiting. */
export function createWorker(queue: QueueName, processor: Processor, connection: IORedis, concurrency: number) {
  const worker = new Worker(queue, tracedProcessor(queue, processor), { connection, concurrency });
  running.push({ worker, connection });
  if (!shutdownInstalled) {
    shutdownInstalled = true;
    const shutdown = async () => {
      await Promise.all(running.map((r) => r.worker.close()));
      await Promise.all([...new Set(running.map((r) => r.connection))].map((c) => c.quit()));
      process.exit(0);
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  }
  return worker;
}

/**
 * Registers a repeating job. Upserting by a fixed scheduler id makes this safe to call from
 * every replica on startup: there is still only one schedule.
 */
export async function scheduleRepeating(queue: QueueName, schedulerId: string, jobName: string, everyMs: number, connection: IORedis) {
  const q = new Queue(queue, { connection });
  try {
    await q.upsertJobScheduler(
      schedulerId,
      { every: everyMs },
      { name: jobName, data: { schemaVersion: 1 }, opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
  } finally {
    await q.close();
  }
}

export type { Job };
export { producerSpan, tracedProcessor, withTraceContext, type TraceCarrier } from './tracing';

/**
 * Auto mode: asks the autopilot to look at a video idea and start its next step. Workers call this
 * when they finish a step; createRow records the GenerationJob (AUTOPILOT) the job reports into.
 */
export async function enqueueAutopilot(
  queue: QueueClient,
  ownerId: string,
  contentItemId: string,
  createRow: (correlationId: string) => Promise<{ id: string }>,
  correlationId: string = randomUUID(),
) {
  const row = await createRow(correlationId);
  return queue.enqueue('autopilot', { schemaVersion: 1, correlationId, ownerId, entityId: contentItemId, jobId: row.id });
}
