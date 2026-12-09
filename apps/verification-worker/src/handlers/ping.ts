import type { JobHandler } from '@uvs/queue';

/** Smoke-test job: proves the queue → worker path end to end. */
export const ping: JobHandler = async (job) => {
  await job.updateProgress(100);
  return { pong: true, correlationId: job.data.correlationId };
};
