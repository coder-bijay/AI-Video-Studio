import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  s3EnvSchema,
  workerEnvSchema,
  z,
} from '@uvs/config';

/** Blank lines copied from .env.example mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const workerConfigSchema = baseEnvSchema
  .extend(redisEnvSchema.shape)
  .extend(databaseEnvSchema.shape)
  .extend(s3EnvSchema.shape)
  .extend(workerEnvSchema.shape)
  .extend({
    VIDEO_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(1),
    /** Without keys, deterministic mock voice and image providers are used (never in production). */
    ELEVENLABS_API_KEY: optional(z.string().min(1)),
    ELEVENLABS_MODEL: optional(z.string().min(1)),
    IMAGE_PROVIDER: optional(z.enum(['openai'])),
    IMAGE_PROVIDER_API_KEY: optional(z.string().min(1)),
    IMAGE_MODEL: optional(z.string().min(1)),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== 'production') return;
    if (!c.ELEVENLABS_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['ELEVENLABS_API_KEY'],
        message: 'required in production',
      });
    if (!c.IMAGE_PROVIDER_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['IMAGE_PROVIDER_API_KEY'],
        message: 'required in production',
      });
  });

export type WorkerConfig = z.output<typeof workerConfigSchema>;

export const loadWorkerConfig = () => loadConfig(workerConfigSchema);
