import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  optionalS3EnvSchema,
  z,
} from '@uvs/config';
import { parseKey } from '@uvs/publishing-core';

/** Blank lines copied from .env.example mean "not set". */
const blank = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema);

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

export const apiEnvSchema = baseEnvSchema
  .extend(databaseEnvSchema.shape)
  .extend(redisEnvSchema.shape)
  .extend(optionalS3EnvSchema.shape)
  .extend({
    /**
     * Read only to know whether the content worker can run (it needs one of them in production);
     * the API never calls an AI provider with them.
     */
    OPENAI_API_KEY: blank(z.string().min(1).optional()),
    GEMINI_API_KEY: blank(z.string().min(1).optional()),
    ANTHROPIC_API_KEY: blank(z.string().min(1).optional()),
    PORT: z.coerce.number().int().positive().default(4000),
    /** Public address for database-kept file links; default: Render's address, then WEB_URL. */
    FILES_PUBLIC_URL: blank(z.url().optional()),
    RENDER_EXTERNAL_URL: blank(z.url().optional()),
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
    COOKIE_SECURE: blank(bool.optional()),
    TRUST_PROXY: z.string().default('loopback'),
    /** Number of proxies in front of the API (e.g. 2 for Vercel → Render). Wins over TRUST_PROXY. */
    TRUST_PROXY_HOPS: blank(z.coerce.number().int().min(0).max(10).optional()),
    /** Login attempts per IP per minute. */
    AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(10),
    /** Used server-side only, to list voices. Blank means the mock voices. */
    ELEVENLABS_API_KEY: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(1).optional(),
    ),
    ELEVENLABS_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
    /** Must match the video worker: `espeak` lists the free voices without an ElevenLabs key. */
    VOICE_PROVIDER: blank(z.enum(['elevenlabs', 'azure', 'gemini', 'espeak']).optional()),
    /** Must match the video worker: Azure AI Speech (free F0 tier) for Nepali and kids' voices. */
    AZURE_SPEECH_KEY: blank(z.string().min(1).optional()),
    AZURE_SPEECH_REGION: blank(
      z
        .string()
        .regex(/^[a-z0-9]+$/)
        .optional(),
    ),
    /** Must match the video worker: whether AI animation (image-to-video) can be offered. */
    MOTION_PROVIDER: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.enum(['free', 'gemini', 'mock']).optional(),
    ),
    /** 32 bytes (base64 or hex) for encrypting OAuth tokens at rest. Required in production. */
    ENCRYPTION_KEY: blank(z.string().min(32).optional()),
    /** Old keys, comma-separated, kept only to decrypt during a key rotation. */
    ENCRYPTION_KEY_PREVIOUS: blank(z.string().optional()),
    /**
     * Who may change server-wide settings such as the platforms' app keys: comma-separated emails.
     * Left empty, the first account created is the admin.
     */
    ADMIN_EMAILS: blank(z.string().optional()),
    /** `mock`: stand-in platforms for development and tests. Never in production. */
    SOCIAL_PROVIDER_MODE: blank(z.enum(['live', 'mock']).default('live')),
    GOOGLE_CLIENT_ID: blank(z.string().min(1).optional()),
    GOOGLE_CLIENT_SECRET: blank(z.string().min(1).optional()),
    INSTAGRAM_CLIENT_ID: blank(z.string().min(1).optional()),
    INSTAGRAM_CLIENT_SECRET: blank(z.string().min(1).optional()),
    TIKTOK_CLIENT_KEY: blank(z.string().min(1).optional()),
    TIKTOK_CLIENT_SECRET: blank(z.string().min(1).optional()),
    /** Minutes between retention sweeps (expired logins, OAuth states, abandoned uploads). 0 = off. */
    RETENTION_INTERVAL_MIN: z.coerce.number().int().min(0).max(1440).default(60),
    /** Seconds between autopilot sweeps (script → media → render for items that ask for it). 0 = off. */
    AUTOPILOT_INTERVAL_SEC: z.coerce.number().int().min(0).max(3600).default(15),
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

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export const API_CONFIG = Symbol('API_CONFIG');

export function loadApiConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}

export const cookieSecure = (c: Pick<ApiConfig, 'COOKIE_SECURE' | 'NODE_ENV'>) =>
  c.COOKIE_SECURE ?? c.NODE_ENV === 'production';

type FeatureKeys = Pick<
  ApiConfig,
  | 'NODE_ENV'
  | 'OPENAI_API_KEY'
  | 'GEMINI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'S3_BUCKET'
  | 'S3_ACCESS_KEY'
  | 'S3_SECRET_KEY'
>;

/** Whether text AI can run: in production the content worker needs a real provider key. */
export const aiConfigured = (c: FeatureKeys) =>
  c.NODE_ENV !== 'production' || !!(c.OPENAI_API_KEY ?? c.GEMINI_API_KEY ?? c.ANTHROPIC_API_KEY);
