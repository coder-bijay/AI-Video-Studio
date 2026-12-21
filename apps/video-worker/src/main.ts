import { join } from 'node:path';
import { fileLinkSettings } from '@uvs/config';
import {
  createDatabaseFileStore,
  createPrismaClient,
  DEAD_LETTER_MESSAGE,
  markDeadLetterFailed,
} from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { QUEUE_NAMES, startWorkerRuntime } from '@uvs/queue';
import { ObjectStorage, scheduleTempSweep } from '@uvs/storage';
import { createMediaAdapters } from '@uvs/video-core';
import { VIDEO_JOBS } from '@uvs/validation';
import { loadWorkerConfig } from './config.js';
import { createAnalyseHandler } from './handlers/analyse.js';
import { createMediaHandler } from './handlers/media.js';
import { closeOpenVideo, createRenderHandler } from './handlers/render.js';
import { ping } from './handlers/ping.js';
import { createShortHandler } from './handlers/short.js';

const config = loadWorkerConfig();
const logger = createLogger({
  service: 'video-worker',
  level: config.LOG_LEVEL,
  pretty: config.NODE_ENV === 'development',
});
const prisma = createPrismaClient(config.DATABASE_URL);
// Without a bucket, files are kept in the database (free plans).
const storage = new ObjectStorage({
  database: { store: createDatabaseFileStore(prisma), ...fileLinkSettings(config) },
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  bucket: config.S3_BUCKET,
  accessKeyId: config.S3_ACCESS_KEY,
  secretAccessKey: config.S3_SECRET_KEY,
  forcePathStyle: config.S3_FORCE_PATH_STYLE,
});
const adapters = createMediaAdapters(config, {
  onVoiceFallback: (from, to, reason) => {
    logger.warn({ from, to, reason }, 'voice provider failed; the backup provider takes over');
  },
});
logger.info(
  {
    voice: adapters.voice.provider,
    image: adapters.image.provider,
    motion: adapters.motion?.provider ?? null,
  },
  'media providers configured',
);

const onDeadLetter = async (data: unknown) => {
  const { generationJobs } = await markDeadLetterFailed(prisma, data);
  // A render that died (for example its worker was killed too often) also closes its video, so
  // the item is not left "rendering" forever.
  const d = data as { ownerId?: unknown; data?: { videoId?: unknown } } | null;
  if (generationJobs && typeof d?.ownerId === 'string' && typeof d.data?.videoId === 'string')
    await closeOpenVideo(prisma, d.ownerId, d.data.videoId, DEAD_LETTER_MESSAGE);
};
const render = createRenderHandler({
  prisma,
  storage,
  adapters,
  logger,
  tempDir: config.TEMP_STORAGE_PATH,
  nepaliVoice: config.NEPALI_VOICE_MODEL
    ? { model: config.NEPALI_VOICE_MODEL, speaker: config.NEPALI_VOICE_SPEAKER }
    : null,
  songSoundfont: config.SONG_SOUNDFONT ?? null,
});

// Short steps: media and reference analysis. Never behind a render (fair queue, P23-09).
startWorkerRuntime({
  queue: QUEUE_NAMES.video,
  redisUrl: config.REDIS_URL,
  concurrency: config.VIDEO_WORKER_CONCURRENCY,
  logger,
  healthPort: config.HEALTH_PORT ?? 4103,
  onDeadLetter,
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
    // Renders queued before the render queue existed still finish here.
    [VIDEO_JOBS.render]: render,
  },
});

// Long steps: renders and Shorts, on their own queue and job limit.
startWorkerRuntime({
  queue: QUEUE_NAMES.render,
  redisUrl: config.REDIS_URL,
  concurrency: config.RENDER_WORKER_CONCURRENCY,
  logger: logger.child({ queue: QUEUE_NAMES.render }),
  onDeadLetter,
  handlers: {
    ping,
    [VIDEO_JOBS.render]: render,
    [VIDEO_JOBS.short]: createShortHandler({
      prisma,
      storage,
      logger,
      tempDir: config.TEMP_STORAGE_PATH,
    }),
  },
});

// Jobs remove their own temp files; this clears what a crash or kill left behind (P14-QA-03).
scheduleTempSweep(join(config.TEMP_STORAGE_PATH, 'videos'), (removed) => {
  logger.info({ removed: removed.length }, 'removed stale temp files');
});
