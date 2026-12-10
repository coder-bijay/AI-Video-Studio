import { join } from 'node:path';
import { createPrismaClient, markDeadLetterFailed } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { ObjectStorage, scheduleTempSweep } from '@uvs/storage';
import { createMediaAdapters } from '@uvs/video-core';
import { VIDEO_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { createAnalyseHandler } from './handlers/analyse.js';
import { createMediaHandler } from './handlers/media.js';
import { createRenderHandler } from './handlers/render.js';
import { ping } from './handlers/ping.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'video-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);
const storage = new ObjectStorage({
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  bucket: config.S3_BUCKET,
  accessKeyId: config.S3_ACCESS_KEY,
  secretAccessKey: config.S3_SECRET_KEY,
  forcePathStyle: config.S3_FORCE_PATH_STYLE,
});
const adapters = createMediaAdapters(config);
logger.info(
  {
    voice: adapters.voice.provider,
    image: adapters.image.provider,
    motion: adapters.motion?.provider ?? null,
  },
  'media providers configured',
);

startWorkerRuntime({
  queue: QUEUE_NAMES.video,
  redisUrl: config.REDIS_URL,
  concurrency: config.VIDEO_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4103,
  onDeadLetter: async (data) => {
    await markDeadLetterFailed(prisma, data);
  },
  handlers: {
    ping,
    [VIDEO_JOBS.media]: createMediaHandler({
      prisma,
      storage,
      adapters,
      logger,
      imageStyle: config.IMAGE_STYLE,
    }),
    [VIDEO_JOBS.analyse]: createAnalyseHandler({
      prisma,
      storage,
      logger,
      tempDir: config.TEMP_STORAGE_PATH,
    }),
    [VIDEO_JOBS.render]: createRenderHandler({
      prisma,
      storage,
      adapters,
      logger,
      tempDir: config.TEMP_STORAGE_PATH,
    }),
  },
});

// Jobs remove their own temp files; this clears what a crash or kill left behind (P14-QA-03).
scheduleTempSweep(join(config.TEMP_STORAGE_PATH, 'videos'), (removed) => {
  logger.info({ removed: removed.length }, 'removed stale temp files');
});
