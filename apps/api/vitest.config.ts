import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const testDb =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/universal_video_test';

// SWC keeps emitDecoratorMetadata, which Nest DI needs (esbuild drops it).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    environment: 'node',
    setupFiles: ['reflect-metadata'],
    // e2e files share one test database: run files one at a time.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      DATABASE_URL: testDb,
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
      S3_BUCKET: 'test-bucket',
      S3_ACCESS_KEY: 'test',
      S3_SECRET_KEY: 'test',
      S3_ENDPOINT: 'http://localhost:9',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123456789',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef012345678',
      WEB_URL: 'http://localhost:3000',
      AUTH_RATE_LIMIT_PER_MIN: '1000',
      ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      SOCIAL_PROVIDER_MODE: 'mock',
    },
  },
});
