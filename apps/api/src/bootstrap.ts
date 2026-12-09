import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { ApiConfig } from './config/app-config.js';

export const API_PREFIX = 'api/v1';

/** Shared app setup used by main.ts and e2e tests so both run the same pipeline. */
export function configureApp(
  app: INestApplication,
  config: Pick<ApiConfig, 'WEB_URL' | 'TRUST_PROXY' | 'TRUST_PROXY_HOPS'>,
): INestApplication {
  const express = app as NestExpressApplication;
  express.set('trust proxy', config.TRUST_PROXY_HOPS ?? config.TRUST_PROXY);
  app.use(helmet());
  app.use(cookieParser());
  app.setGlobalPrefix(API_PREFIX);
  app.enableCors({ origin: config.WEB_URL, credentials: true });
  app.enableShutdownHooks();
  return app;
}
