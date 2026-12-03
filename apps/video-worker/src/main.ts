import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'video-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});

startWorkerRuntime({
  queue: QUEUE_NAMES.video,
  redisUrl: config.REDIS_URL,
  concurrency: config.VIDEO_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4103,
  handlers: { ping },
});
