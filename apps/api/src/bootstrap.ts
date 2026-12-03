import type { INestApplication } from '@nestjs/common';
import type { ApiConfig } from './config/app-config.js';

export const API_PREFIX = 'api/v1';

/** Shared app setup used by main.ts and e2e tests so both run the same pipeline. */
export function configureApp(
  app: INestApplication,
  config: Pick<ApiConfig, 'WEB_URL'>,
): INestApplication {
  app.setGlobalPrefix(API_PREFIX);
  app.enableCors({ origin: config.WEB_URL, credentials: true });
  app.enableShutdownHooks();
  return app;
}
