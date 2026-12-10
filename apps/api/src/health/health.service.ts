import { Inject, Injectable } from '@nestjs/common';
import { isDatabaseHealthy, type PrismaClient } from '@uvs/database';
import type { ObjectStorage } from '@uvs/storage';
import type { Redis } from 'ioredis';
import { aiConfigured, API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { PRISMA, REDIS, STORAGE } from '../infra/infra.module.js';

export type CheckResult = 'up' | 'down';
export interface Readiness {
  status: 'ok' | 'degraded';
  checks: {
    database: CheckResult;
    redis: CheckResult;
    storage: CheckResult | 'not_configured';
    ai: 'configured' | 'not_configured';
  };
}

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([
    p,
    new Promise<T>((resolve) => {
      setTimeout(() => {
        resolve(fallback);
      }, ms);
    }),
  ]);

@Injectable()
export class HealthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  private async redisUp(): Promise<boolean> {
    try {
      if (this.redis.status === 'wait' || this.redis.status === 'end') await this.redis.connect();
      await this.redis.ping();
      return true;
    } catch {
      return false;
    }
  }

  async readiness(): Promise<Readiness> {
    const [db, redis, storage] = await Promise.all([
      withTimeout(isDatabaseHealthy(this.prisma), 2000, false),
      withTimeout(this.redisUp(), 2000, false),
      withTimeout(this.storage.isHealthy(), 2000, false),
    ]);
    const ai = aiConfigured(this.config);
    const checks: Readiness['checks'] = {
      database: db ? 'up' : 'down',
      redis: redis ? 'up' : 'down',
      storage: !this.storage.configured ? 'not_configured' : storage ? 'up' : 'down',
      ai: ai ? 'configured' : 'not_configured',
    };
    // Missing keys count as degraded: sign-in and editing work, generating videos does not.
    return { status: db && redis && storage && ai ? 'ok' : 'degraded', checks };
  }
}
