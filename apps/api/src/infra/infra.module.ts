import {
  Global,
  Inject,
  Module,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { fileLinkSettings } from '@uvs/config';
import { createDatabaseFileStore, createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger, type Logger } from '@uvs/logger';
import { ObjectStorage } from '@uvs/storage';
import { Redis } from 'ioredis';
import { API_CONFIG, type ApiConfig, loadApiConfig } from '../config/app-config.js';

import { QueueService } from './queue.service.js';
import { LOGGER, PRISMA, REDIS, STORAGE } from './tokens.js';

export { LOGGER, PRISMA, REDIS, STORAGE };

/** Process-wide infrastructure clients, created once and closed on shutdown. */
@Global()
@Module({
  providers: [
    { provide: API_CONFIG, useFactory: () => loadApiConfig() },
    {
      provide: LOGGER,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig) =>
        createLogger({ service: 'api', level: c.LOG_LEVEL, pretty: c.NODE_ENV === 'development' }),
    },
    {
      provide: PRISMA,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig) => createPrismaClient(c.DATABASE_URL),
    },
    {
      provide: REDIS,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig) =>
        new Redis(c.REDIS_URL, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        }),
    },
    {
      provide: STORAGE,
      inject: [API_CONFIG, PRISMA],
      useFactory: (c: ApiConfig, prisma: PrismaClient) =>
        new ObjectStorage({
          database: {
            store: createDatabaseFileStore(prisma),
            ...fileLinkSettings(c),
          },
          endpoint: c.S3_ENDPOINT,
          publicEndpoint: c.S3_PUBLIC_ENDPOINT,
          region: c.S3_REGION,
          bucket: c.S3_BUCKET,
          accessKeyId: c.S3_ACCESS_KEY,
          secretAccessKey: c.S3_SECRET_KEY,
          forcePathStyle: c.S3_FORCE_PATH_STYLE,
        }),
    },
    QueueService,
  ],
  exports: [API_CONFIG, LOGGER, PRISMA, REDIS, STORAGE, QueueService],
})
export class InfraModule implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /** Local/dev convenience: create the private bucket. Production buckets are provisioned by infra. */
  async onApplicationBootstrap() {
    if (this.config.NODE_ENV === 'production') return;
    try {
      await this.storage.ensureBucket();
    } catch (err) {
      this.logger.warn(
        { err: (err as Error).message },
        'object storage unavailable; bucket not ensured',
      );
    }
  }

  async onApplicationShutdown(signal?: string) {
    this.logger.info({ signal }, 'closing infrastructure clients');
    await Promise.allSettled([this.prisma.$disconnect(), this.redis.quit()]);
  }
}
