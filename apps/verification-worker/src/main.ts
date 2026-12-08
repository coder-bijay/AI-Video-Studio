import { createPrismaClient, markDeadLetterFailed } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { VERIFICATION_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';
import { createVerifyHandler } from './handlers/verify.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'verification-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);

startWorkerRuntime({
  queue: QUEUE_NAMES.verification,
  redisUrl: config.REDIS_URL,
  concurrency: config.VERIFICATION_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4102,
  onDeadLetter: async (data) => {
    await markDeadLetterFailed(prisma, data);
  },
  handlers: { ping, [VERIFICATION_JOBS.run]: createVerifyHandler({ prisma, logger }) },
});
