import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'content-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});

startWorkerRuntime({
  queue: QUEUE_NAMES.content,
  redisUrl: config.REDIS_URL,
  concurrency: config.CONTENT_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4101,
  handlers: { ping },
});
