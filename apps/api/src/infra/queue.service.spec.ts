import { describe, expect, it } from 'vitest';
import type { ApiConfig } from '../config/app-config.js';
import { QueueService } from './queue.service.js';

const logger = { warn: () => undefined, error: () => undefined } as never;
const svc = (env: Partial<ApiConfig>) =>
  new QueueService({ NODE_ENV: 'production', REDIS_URL: 'redis://x', ...env } as ApiConfig, logger);
const s3 = { S3_BUCKET: 'b', S3_ACCESS_KEY: 'a', S3_SECRET_KEY: 's' };
const payload = {} as never;

describe('QueueService without keys', () => {
  it('refuses content jobs without an AI key, before touching Redis', async () => {
    await expect(svc(s3).enqueue('content', 'x', payload)).rejects.toMatchObject({
      response: {
        code: 'FEATURE_NOT_CONFIGURED',
        message: expect.stringMatching(/GEMINI_API_KEY/),
      },
    });
  });
  it('runs video and publishing jobs without a bucket (files go to the database)', () => {
    const q = svc({ GEMINI_API_KEY: 'g' });
    expect(q.notReady('video')).toBeNull();
    expect(q.notReady('publishing')).toBeNull();
    expect(q.notReady('content')).toBeNull();
    expect(q.notReady('verification')).toBeNull();
  });
  it('allows everything once the keys are set, and AI is not required outside production', () => {
    expect(svc({ GEMINI_API_KEY: 'g', ...s3 }).notReady('video')).toBeNull();
    expect(svc({ NODE_ENV: 'development', ...s3 }).notReady('content')).toBeNull();
  });
});
