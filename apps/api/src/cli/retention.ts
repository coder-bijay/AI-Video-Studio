/**
 * One retention sweep, for a scheduler outside the API (cron, Kubernetes CronJob):
 *   pnpm --filter @uvs/api retention:run
 * The API also sweeps on its own every RETENTION_INTERVAL_MIN minutes; running both is safe.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { RetentionService } from '../operations/retention.service.js';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const result = await app.get(RetentionService).run();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    await app.close();
  }
}

main().then(
  // Queue clients can keep a socket open after close; a one-shot command must end.
  () => process.exit(0),
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
