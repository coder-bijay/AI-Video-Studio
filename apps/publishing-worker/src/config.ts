import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  fileLinkEnvSchema,
  optionalS3EnvSchema,
  workerEnvSchema,
  z,
} from '@uvs/config';
import { parseKey } from '@uvs/publishing-core';

/** Blank lines copied from .env.example mean "not set". */
const blank = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema);

export const workerConfigSchema = baseEnvSchema
  .extend(redisEnvSchema.shape)
  .extend(databaseEnvSchema.shape)
  .extend(optionalS3EnvSchema.shape)
  .extend(fileLinkEnvSchema.shape)
  .extend(workerEnvSchema.shape)
  .extend({
    PUBLISH_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    /** Must match the API: the same key decrypts the tokens it stored. */
    ENCRYPTION_KEY: blank(z.string().min(32).optional()),
    ENCRYPTION_KEY_PREVIOUS: blank(z.string().optional()),
    SOCIAL_PROVIDER_MODE: blank(z.enum(['live', 'mock']).default('live')),
    GOOGLE_CLIENT_ID: blank(z.string().min(1).optional()),
    GOOGLE_CLIENT_SECRET: blank(z.string().min(1).optional()),
    INSTAGRAM_CLIENT_ID: blank(z.string().min(1).optional()),
    INSTAGRAM_CLIENT_SECRET: blank(z.string().min(1).optional()),
    TIKTOK_CLIENT_KEY: blank(z.string().min(1).optional()),
    TIKTOK_CLIENT_SECRET: blank(z.string().min(1).optional()),
    /** How often to ask a platform whether an upload finished processing, and for how long. */
    PUBLISH_POLL_MS: z.coerce.number().int().min(1000).default(15_000),
    PUBLISH_MAX_POLLS: z.coerce.number().int().min(1).default(240),
    TEMP_STORAGE_PATH: z.string().min(1).default('/tmp/universal-video'),
  })
  .superRefine((c, ctx) => {
    if (c.ENCRYPTION_KEY)
      try {
        parseKey(c.ENCRYPTION_KEY);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['ENCRYPTION_KEY'],
          message: 'must be 32 bytes, base64 or hex',
        });
      }
    if (c.NODE_ENV !== 'production') return;
    if (!c.ENCRYPTION_KEY)
      ctx.addIssue({ code: 'custom', path: ['ENCRYPTION_KEY'], message: 'required in production' });
    if (c.SOCIAL_PROVIDER_MODE === 'mock')
      ctx.addIssue({
        code: 'custom',
        path: ['SOCIAL_PROVIDER_MODE'],
        message: 'mock is not allowed in production',
      });
  });

export type WorkerConfig = z.output<typeof workerConfigSchema>;

export const loadWorkerConfig = () => loadConfig(workerConfigSchema);
