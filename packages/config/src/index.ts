import { z } from 'zod';

export { z };

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export const databaseEnvSchema = z.object({ DATABASE_URL: z.url() });
export const redisEnvSchema = z.object({ REDIS_URL: z.url() });

export const s3EnvSchema = z.object({
  S3_ENDPOINT: z.url().optional(),
  /** Endpoint browsers use for signed URLs, when it differs from the internal one (e.g. Docker). */
  S3_PUBLIC_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  // A blank line copied from .env.example means the default, not an empty region (which crashes the S3 client).
  S3_REGION: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(1).default('us-east-1'),
  ),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z.preprocess((v) => (v === '' ? undefined : v), bool.default(true)),
});

/**
 * The same settings, all optional: the API starts without storage (uploads and video then answer
 * "storage is not set up yet") so the rest of the app works while the bucket is being set up.
 */
const blankOptional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
export const optionalS3EnvSchema = s3EnvSchema.extend({
  S3_ENDPOINT: blankOptional(z.url()),
  S3_BUCKET: blankOptional(z.string().min(1)),
  S3_ACCESS_KEY: blankOptional(z.string().min(1)),
  S3_SECRET_KEY: blankOptional(z.string().min(1)),
});

/** True when the bucket name and both keys are set. */
export const isS3Configured = (c: {
  S3_BUCKET?: string | undefined;
  S3_ACCESS_KEY?: string | undefined;
  S3_SECRET_KEY?: string | undefined;
}) => !!(c.S3_BUCKET && c.S3_ACCESS_KEY && c.S3_SECRET_KEY);

/**
 * Links to files kept in the database (no bucket): where browsers reach the API and the secret
 * that signs the links. The public address defaults to Render's own address, then WEB_URL.
 */
export const fileLinkEnvSchema = z.object({
  FILES_PUBLIC_URL: blankOptional(z.url()),
  /** Set by Render on every service. */
  RENDER_EXTERNAL_URL: blankOptional(z.url()),
  WEB_URL: blankOptional(z.url()),
  JWT_ACCESS_SECRET: blankOptional(z.string().min(32)),
});

/** The database storage's link settings from the environment (undefined parts: no links). */
export const fileLinkSettings = (c: {
  FILES_PUBLIC_URL?: string | undefined;
  RENDER_EXTERNAL_URL?: string | undefined;
  WEB_URL?: string | undefined;
  JWT_ACCESS_SECRET?: string | undefined;
}) => ({
  signingSecret: c.JWT_ACCESS_SECRET,
  publicBaseUrl: c.FILES_PUBLIC_URL ?? c.RENDER_EXTERNAL_URL ?? c.WEB_URL,
});

export const workerEnvSchema = z.object({
  HEALTH_PORT: z.coerce.number().int().positive().optional(),
});

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/**
 * Validate environment variables against a schema. Error messages name the variables
 * but never echo their values, so secrets cannot leak through startup logs.
 */
export function loadConfig<T extends z.ZodType>(
  schema: T,
  env: Record<string, string | undefined> = process.env,
): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return result.data;
}
