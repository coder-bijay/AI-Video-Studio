import { createLlmAdapter } from '@uvs/ai-core';
import { createPrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { CONTENT_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';
import { createUnderstandHandler } from './handlers/understand.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'content-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);
const llm = createLlmAdapter(config);
logger.info({ provider: llm.provider, model: llm.model }, 'AI provider configured');

// The runtime handles SIGTERM/SIGINT: in-flight jobs finish, then the process exits.
startWorkerRuntime({
  queue: QUEUE_NAMES.content,
  redisUrl: config.REDIS_URL,
  concurrency: config.CONTENT_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4101,
  handlers: { ping, [CONTENT_JOBS.understand]: createUnderstandHandler({ prisma, llm, logger }) },
});
