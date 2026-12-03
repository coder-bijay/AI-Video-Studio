import { describe, expect, it } from 'vitest';
import { baseEnvSchema, ConfigError, databaseEnvSchema, loadConfig, s3EnvSchema } from './index.js';

describe('loadConfig', () => {
  it('parses and applies defaults', () => {
    const cfg = loadConfig(baseEnvSchema.extend(databaseEnvSchema.shape), {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    });
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.LOG_LEVEL).toBe('info');
  });

  it('does not echo secret values in errors', () => {
    const secret = 'super-secret-value';
    try {
      loadConfig(s3EnvSchema, {
        S3_BUCKET: 'b',
        S3_ACCESS_KEY: 'k',
        S3_SECRET_KEY: '',
        S3_ENDPOINT: secret,
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).not.toContain(secret);
      expect((e as Error).message).toContain('S3_SECRET_KEY');
    }
  });
});
