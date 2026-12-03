import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { Logger } from '@uvs/logger';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { PinoLoggerService } from './common/pino-logger.service.js';
import { API_CONFIG, type ApiConfig } from './config/app-config.js';
import { LOGGER } from './infra/infra.module.js';

async function main() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get<ApiConfig>(API_CONFIG);
  const logger = app.get<Logger>(LOGGER);
  app.useLogger(new PinoLoggerService(logger));
  configureApp(app, config);
  await app.listen(config.PORT);
  logger.info({ port: config.PORT }, 'api listening');
}

void main();
