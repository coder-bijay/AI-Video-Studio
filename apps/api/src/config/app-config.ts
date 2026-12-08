import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  s3EnvSchema,
  z,
} from '@uvs/config';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

export const apiEnvSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend(s3EnvSchema.shape)
  .extend({
    PORT: z.coerce.number().int().positive().default(4000),
    WEB_URL: z.url().default('http://localhost:3000'),
    /** HS256 signing key for short-lived access JWTs. */
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    /** HMAC pepper for hashing opaque refresh tokens at rest. */
    JWT_REFRESH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_SEC: z.coerce
      .number()
      .int()
      .min(3600)
      .default(7 * 24 * 3600),
    SESSION_MAX_AGE_SEC: z.coerce
      .number()
      .int()
      .min(3600)
      .default(30 * 24 * 3600),
    /** Concurrent refreshes with the same token inside this window are a race, not theft. */
    REFRESH_REUSE_GRACE_SEC: z.coerce.number().int().min(0).max(60).default(10),
    /** Defaults to true in production. Secure cookies also get __Host- / __Secure- prefixes. */
    COOKIE_SECURE: bool.optional(),
    TRUST_PROXY: z.string().default('loopback'),
    /** Login attempts per IP per minute. */
    AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(10),
    /** Used server-side only, to list voices. Blank means the mock voices. */
    ELEVENLABS_API_KEY: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(1).optional(),
    ),
    ELEVENLABS_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
    /** Must match the video worker: whether AI animation (image-to-video) can be offered. */
    MOTION_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['mock']).optional()),
  });

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}

export const cookieSecure = (c: Pick<ApiConfig, 'COOKIE_SECURE' | 'NODE_ENV'>) =>
  c.COOKIE_SECURE ?? c.NODE_ENV === 'production';
