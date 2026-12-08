import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createQueue,
  createWorker,
  deadLetterQueueName,
  jobIdFor,
  redisConnection,
} from './index.js';
import { Queue } from 'bullmq';

// Real Redis (CI service / local). DB 15 keeps test jobs away from development queues.
const connection = redisConnection(process.env.QUEUE_TEST_REDIS_URL ?? 'redis://localhost:6379/15');
const envelope = (id: string) => ({
  schemaVersion: 1 as const,
  correlationId: 'c',
  ownerId: '00000000-0000-4000-8000-000000000001',
  entityId: id,
  generationJobId: '00000000-0000-4000-8000-000000000002',
});

describe('queue round trip (real Redis)', () => {
  const queue = createQueue('content', connection);
  const dlq = new Queue(deadLetterQueueName('content'), { connection });

  beforeAll(async () => {
    await queue.obliterate({ force: true });
    await dlq.obliterate({ force: true });
  });
  afterAll(async () => {
    await queue.obliterate({ force: true });
    await dlq.obliterate({ force: true });
    await Promise.all([queue.close(), dlq.close()]);
  });

  it('accepts derived job ids, de-duplicates and processes valid envelopes', async () => {
    const id = jobIdFor('content.understand', envelope('m1'));
    await queue.add('content.understand', envelope('m1'), { jobId: id });
    await queue.add('content.understand', envelope('m1'), { jobId: id }); // duplicate enqueue
    expect(await queue.getJobCountByTypes('waiting', 'delayed', 'active')).toBe(1);

    const seen: string[] = [];
    const { worker, dlq: workerDlq } = createWorker(
      'content',
      (job) => {
        seen.push(job.data.entityId);
        return Promise.resolve('ok');
      },
      { connection },
    );
    await new Promise<void>((resolve) =>
      worker.on('completed', () => {
        resolve();
      }),
    );
    await Promise.all([worker.close(), workerDlq.close()]);
    expect(seen).toEqual(['m1']);
  });

  it('moves invalid payloads straight to the dead-letter queue', async () => {
    await queue.add('content.understand', { schemaVersion: 2 }, { jobId: 'bad-1', attempts: 3 });
    const { worker, dlq: workerDlq } = createWorker('content', () => Promise.resolve('never'), {
      connection,
    });
    await new Promise<void>((resolve) =>
      worker.on('failed', () => {
        resolve();
      }),
    );
    await new Promise((r) => setTimeout(r, 200));
    await Promise.all([worker.close(), workerDlq.close()]);
    const dead = await dlq.getJobs(['waiting']);
    expect(dead).toHaveLength(1);
    expect(dead[0]?.data).toMatchObject({
      failedReason: expect.stringContaining('Invalid payload'),
    });
  });
});
