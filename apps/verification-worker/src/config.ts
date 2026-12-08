import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  workerEnvSchema,
  z,
} from '@uvs/config';

export const workerConfigSchema = baseEnvSchema
  .extend(redisEnvSchema.shape)
  .extend(databaseEnvSchema.shape)
  .extend(workerEnvSchema.shape)
  .extend({ VERIFICATION_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2) });

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export const loadWorkerConfig = () => loadConfig(workerConfigSchema);
