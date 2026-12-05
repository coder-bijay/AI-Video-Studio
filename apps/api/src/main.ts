import './tracing';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { config, logger } from './common/common';
import { createRedis } from '@avs/queue';
import { rateLimit, redisHitStore, useHitStore } from './common/rate-limit';
import { httpMetrics } from './ops/metrics';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: config.WEB_URL, credentials: true });
  app.use(cookieParser());
  // Self-hosted: Caddy → Next (rewrite) → API is 2 hops; behind one load balancer it is 1.
  app.getHttpAdapter().getInstance().set('trust proxy', config.TRUST_PROXY_HOPS);
  // Several API instances share their counts through Redis; one instance can keep them in memory.
  if (config.RATE_LIMIT_STORE === 'redis')
    useHitStore(redisHitStore(createRedis(config.REDIS_URL)), (e) => logger.warn('rate limit store unavailable; request allowed', { err: e.message }));
  app.use('/api/v1/auth/login', rateLimit({ prefix: 'login', windowMs: 15 * 60_000, max: 10 }));
  // Previews are billed provider calls, so they get a much tighter budget.
  // Openverse gives anonymous clients a small budget; keep one user from spending it all.
  app.use('/api/v1/stock-images', rateLimit({ prefix: 'stock', windowMs: 60_000, max: 20 }));
  app.use('/api/v1/voices/preview', rateLimit({ prefix: 'voice-preview', windowMs: 60_000, max: 10 }));
  const accountDeletionLimit = rateLimit({ prefix: 'account-delete', windowMs: 15 * 60_000, max: 5 });
  app.use('/api/v1/users/me', (req: Request, res: Response, next: NextFunction) => (req.method === 'DELETE' ? accountDeletionLimit(req, res, next) : next()));
  app.use('/api/v1', rateLimit({ prefix: 'api', windowMs: 60_000, max: 300 }));

  app.use(httpMetrics);

  // Correlation id + structured access log (no bodies, no cookies).
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.get('x-request-id') ?? randomUUID();
    res.setHeader('x-request-id', requestId);
    const start = Date.now();
    res.on('finish', () => logger.info('request', { requestId, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start }));
    next();
  });

  app.enableShutdownHooks();
  await app.listen(config.PORT);
  logger.info('api listening', { port: config.PORT });
}

void bootstrap();
