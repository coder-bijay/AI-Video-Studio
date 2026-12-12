import { describe, expect, it } from 'vitest';
import { workerConfigSchema } from './config.js';

const base = {
  NODE_ENV: 'development',
  REDIS_URL: 'redis://localhost:6379',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
};

describe('content worker config', () => {
  it('treats blank AI settings as unset and falls back to the mock provider', () => {
    const c = workerConfigSchema.parse({
      ...base,
      AI_PROVIDER: '',
      OPENAI_API_KEY: '',
      OPENAI_MODEL: '',
    });
    expect(c).toMatchObject({ AI_PROVIDER: 'mock', OPENAI_MODEL: 'gpt-5.4-mini' });
  });

  it('uses OpenAI when a key is present', () => {
    expect(workerConfigSchema.parse({ ...base, OPENAI_API_KEY: 'sk-x' }).AI_PROVIDER).toBe(
      'openai',
    );
  });

  it('starts with Claude when it is the only key, and needs a key when chosen', () => {
    expect(workerConfigSchema.parse({ ...base, ANTHROPIC_API_KEY: 'a' }).AI_PROVIDER).toBe(
      'anthropic',
    );
    expect(workerConfigSchema.safeParse({ ...base, AI_PROVIDER: 'anthropic' }).success).toBe(false);
  });

  it('refuses the mock provider in production and OpenAI without a key', () => {
    expect(
      workerConfigSchema.safeParse({ ...base, NODE_ENV: 'production', AI_PROVIDER: 'mock' })
        .success,
    ).toBe(false);
    expect(workerConfigSchema.safeParse({ ...base, AI_PROVIDER: 'openai' }).success).toBe(false);
  });
});
