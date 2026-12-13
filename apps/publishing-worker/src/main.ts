import { join } from 'node:path';
import { fileLinkSettings } from '@uvs/config';
import { createDatabaseFileStore, createPrismaClient, markDeadLetterFailed } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { createSocialAdapters, SocialAdapterRegistry, TokenCipher } from '@uvs/publishing-core';
import { createQueue, QUEUE_NAMES, redisConnection, startWorkerRuntime } from '@uvs/queue';
import { ObjectStorage, scheduleTempSweep } from '@uvs/storage';
import { PUBLISH_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { ping } from './handlers/ping.js';
import { createPublishHandler } from './handlers/publish.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'publishing-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);
// Without a bucket, files are kept in the database (free plans).
const storage = new ObjectStorage({
  database: { store: createDatabaseFileStore(prisma), ...fileLinkSettings(config) },
  endpoint: config.S3_ENDPOINT,
  publicEndpoint: config.S3_PUBLIC_ENDPOINT,
  region: config.S3_REGION,
  bucket: config.S3_BUCKET,
  accessKeyId: config.S3_ACCESS_KEY,
  secretAccessKey: config.S3_SECRET_KEY,
  forcePathStyle: config.S3_FORCE_PATH_STYLE,
});
const cipher = config.ENCRYPTION_KEY
  ? new TokenCipher(
      config.ENCRYPTION_KEY,
      (config.ENCRYPTION_KEY_PREVIOUS ?? '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    )
  : null;
// Environment keys plus the ones an admin saved in the app (Phase 24), rebuilt every 30 s.
const registry = new SocialAdapterRegistry(
  config,
  () => prisma.platformAppCredential.findMany(),
  cipher,
);
const adapters = createSocialAdapters(config);
const followUps = createQueue(QUEUE_NAMES.publishing, redisConnection(config.REDIS_URL));
logger.info(
  {
    mode: config.SOCIAL_PROVIDER_MODE,
    platforms: Object.entries(adapters)
      .filter(([, a]) => a)
      .map(([p]) => p),
    encryption: !!cipher,
  },
  'publishing configured',
);

startWorkerRuntime({
  queue: QUEUE_NAMES.publishing,
  redisUrl: config.REDIS_URL,
  concurrency: config.PUBLISH_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4104,
  onDeadLetter: async (data) => {
    await markDeadLetterFailed(prisma, data);
  },
  handlers: {
    ping,
    [PUBLISH_JOBS.publish]: createPublishHandler({
      prisma,
      storage,
      cipher,
      adapters: () => registry.current(),
      logger,
      tempDir: config.TEMP_STORAGE_PATH,
      pollMs: config.PUBLISH_POLL_MS,
      maxPolls: config.PUBLISH_MAX_POLLS,
      requeue: async (payload, jobId, delayMs) => {
        await followUps.add(PUBLISH_JOBS.publish, payload, {
          jobId,
          delay: Math.max(0, Math.round(delayMs)),
        });
      },
    }),
  },
});

// Jobs remove their own temp files; this clears what a crash or kill left behind (P14-QA-03).
scheduleTempSweep(join(config.TEMP_STORAGE_PATH, 'publish'), (removed) => {
  logger.info({ removed: removed.length }, 'removed stale temp files');
});
