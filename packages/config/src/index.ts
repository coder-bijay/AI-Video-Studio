import { z } from 'zod';
import { loadRootEnv } from './env-file';

const bool = (d: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(d)
    .transform((v) => v === 'true');

/**
 * Every setting the backend reads, in one validated place. Values come from the root .env
 * (loaded automatically) or the real environment. Only a few need setting; see .env.example
 * for those and docs/configuration.md for the full list with defaults.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5432/universal_video'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  WEB_URL: z.string().default('http://localhost:3000'),
  /** Where the Next.js server forwards /api/v1 (read by apps/web/next.config.mjs). */
  API_INTERNAL_URL: z.string().default('http://localhost:4000'),
  LOG_LEVEL: z.enum(['debug', 'info']).default('info'),
  ADMIN_EMAIL: z.string().email().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().default('change-me'),
  JWT_ACCESS_SECRET: z.string().min(8).default('dev-access-secret-change-me'),
  JWT_REFRESH_SECRET: z.string().min(8).default('dev-refresh-secret-change-me'),
  ENCRYPTION_KEY: z.string().optional().default(''),
  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  /** Endpoint in signed URLs handed to browsers, when S3_ENDPOINT is private. Empty = S3_ENDPOINT. */
  S3_PUBLIC_ENDPOINT: z.string().optional().default(''),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('universal-video-assets'),
  S3_ACCESS_KEY: z.string().default('minioadmin'),
  S3_SECRET_KEY: z.string().default('minioadmin'),
  /**
   * Text AI. Every AI with a key joins one chain (OpenAI → Gemini → Claude): a call that fails on one
   * (daily limit, no credits, busy) goes to the next. AI_PROVIDER puts one first; mock = no AI.
   */
  AI_PROVIDER: z.enum(['', 'openai', 'gemini', 'claude', 'mock']).default(''),
  /** Chain order, comma separated; empty = openai,gemini,claude. AIs without a key are skipped. */
  AI_PROVIDERS: z.string().optional().default(''),
  /** failover: first ready AI each time. balance: ready AIs take turns. */
  AI_STRATEGY: z.enum(['', 'failover', 'balance']).default(''),
  /** false = only the first AI, no fallback. */
  AI_FAILOVER: z.enum(['', 'true', 'false']).default(''),
  /** Claude (Anthropic API key from console.anthropic.com); last in the default chain. */
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  /** Empty = claude-opus-5-5. */
  ANTHROPIC_MODEL: z.string().optional().default(''),
  /** Free key from Google AI Studio (aistudio.google.com); uses Gemini's OpenAI-compatible endpoint. */
  GEMINI_API_KEY: z.string().optional().default(''),
  /** Empty = gemini-3.5-flash-lite (free tier). */
  GEMINI_MODEL: z.string().optional().default(''),
  /** AI Studio models tried in turn (each free model has its own daily allowance); empty = the free list in ai-core. */
  GEMINI_MODELS: z.string().optional().default(''),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  /** Any OpenAI-compatible API; empty = https://api.openai.com/v1 (validated by the provider factory). */
  OPENAI_BASE_URL: z.string().optional().default(''),
  ELEVENLABS_API_KEY: z.string().optional().default(''),
  /** Empty = eleven_v4: ElevenLabs' most natural, expressive model, 90+ languages (multilingual_v2 has no Nepali). */
  ELEVENLABS_MODEL: z.string().optional().default(''),
  ELEVENLABS_BASE_URL: z.string().optional().default(''),
  OPENVERSE_BASE_URL: z.string().optional().default(''),
  /**
   * Fact-check sources: ai | wikipedia | none. Empty = ai (the writing AI suggests pages, which are
   * opened and judged) when OpenAI or Gemini is configured, with Wikipedia as the fallback when
   * WIKIPEDIA_USER_AGENT is set; else wikipedia when WIKIPEDIA_USER_AGENT is set; else none.
   */
  SEARCH_PROVIDER: z.enum(['', 'ai', 'wikipedia', 'none']).default(''),
  WIKIPEDIA_USER_AGENT: z.string().optional().default(''),
  WIKIPEDIA_LANG: z.string().default('en'),
  /** Social publishing (YouTube via Google OAuth; Instagram/TikTok stay review-gated until approved). */
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  INSTAGRAM_CLIENT_ID: z.string().optional().default(''),
  INSTAGRAM_CLIENT_SECRET: z.string().optional().default(''),
  TIKTOK_CLIENT_KEY: z.string().optional().default(''),
  TIKTOK_CLIENT_SECRET: z.string().optional().default(''),
  /** Local end-to-end tests only (loopback, refused in production). */
  YOUTUBE_FAKE_BASE_URL: z.string().optional().default(''),
  /** Phase 8 — free stock images (Openverse, no key). none hides the stock search. */
  STOCK_IMAGE_PROVIDER: z.enum(['openverse', 'none']).default('openverse'),
  /**
   * Auto mode — AI pictures for scenes, made from the topic and the scene's verified facts and checked
   * before use: openai (gpt-image) | gemini (Gemini image models) | none. Empty = the text AI's provider, else
   * whichever key is set. Needs an API key with image access (paid on both); without it, public domain photos.
   */
  IMAGE_PROVIDER: z.enum(['', 'openai', 'gemini', 'none']).default(''),
  /** Image model id. Empty = gpt-image-1 (OpenAI) or gemini-2.5-flash-image (Gemini). */
  IMAGE_MODEL: z.string().optional().default(''),
  /**
   * Auto mode — short AI clips made from a scene's checked AI picture: gemini (Veo) | openai (Sora) | none.
   * Empty = the AI picture provider. Paid on both; without access the still pictures are kept.
   */
  VIDEO_PROVIDER: z.enum(['', 'openai', 'gemini', 'none']).default(''),
  /** Clip model id. Empty = veo-3.0-fast-generate-001 (Gemini) or sora-2 (OpenAI). */
  VIDEO_MODEL: z.string().optional().default(''),
  /** Most AI clip attempts per video (cost cap; a rejected clip counts); 0 = no clips. */
  AI_VIDEO_MAX_SCENES: z.coerce.number().int().min(0).max(20).default(2),
  OPENVERSE_USER_AGENT: z.string().optional().default(''),
  /** Phase 14 — malware scanning of uploads and stock imports (ClamAV, free). off | clamav. */
  MALWARE_SCAN: z.enum(['off', 'clamav']).default('off'),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  CONTENT_WORKER_CONCURRENCY: z.coerce.number().default(4),
  /** Auto mode: how often stalled items are looked at again and dead steps released (seconds). */
  AUTOPILOT_SWEEP_INTERVAL_SEC: z.coerce.number().int().min(15).max(3600).default(60),
  VERIFICATION_WORKER_CONCURRENCY: z.coerce.number().default(2),
  VIDEO_WORKER_CONCURRENCY: z.coerce.number().default(1),
  PUBLISH_WORKER_CONCURRENCY: z.coerce.number().default(2),
  /** Calls in flight at once per process, per outside service (busy answers are waited out and retried). */
  /** memory: one API instance. redis: limits shared by every API instance (use when running more than one). */
  RATE_LIMIT_STORE: z.enum(['memory', 'redis']).default('memory'),
  AI_MAX_CONCURRENT: z.coerce.number().int().min(1).max(50).default(4),
  VOICE_MAX_CONCURRENT: z.coerce.number().int().min(1).max(20).default(2),
  STOCK_MAX_CONCURRENT: z.coerce.number().int().min(1).max(10).default(2),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  TEMP_STORAGE_PATH: z.string().default('/tmp/universal-video'),
  /** One font file for on-screen text. Empty = the Noto family for each line's script, via fontconfig. */
  FONT_FILE: z.string().optional().default(''),
  /** Default for "burn in captions" when a render does not say. */
  BURN_SUBTITLES: bool('false'),
  /** Retention sweep. false = dry run: it only reports what it would delete. */
  RETENTION_ENABLED: bool('false'),
  RETENTION_SWEEP_INTERVAL_HOURS: z.coerce.number().min(1).max(168).default(6),
  RETENTION_UNCONFIRMED_UPLOAD_HOURS: z.coerce.number().min(1).default(24),
  RETENTION_UNAPPROVED_RENDER_DAYS: z.coerce.number().min(7).default(90),
  RETENTION_TEMP_DIR_HOURS: z.coerce.number().min(1).default(24),
  /** Provider usage events older than this are pruned (the cost dashboard reads the last 30 days). */
  RETENTION_USAGE_EVENT_DAYS: z.coerce.number().min(90).default(400),
  /** Bearer token for GET /api/v1/ops/metrics. Unset = endpoint disabled (404). */
  METRICS_TOKEN: z.string().optional().default(''),
  /** Reverse proxies in front of the API (Express "trust proxy"); sets which X-Forwarded-For entry is the client. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /** OpenTelemetry traces (OTLP/HTTP). Off when empty; the OTel SDK also reads its standard OTEL_* variables. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional().default(''),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cached: AppConfig | null = null;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (cached) return cached;
  if (env === process.env) loadRootEnv();
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    // Only print field names, never values (could be secrets).
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    for (const k of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'ADMIN_PASSWORD'] as const) {
      if (parsed.data[k].includes('change-me')) throw new Error(`${k} must be set in production`);
    }
    if (!parsed.data.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY must be set in production');
    if (parsed.data.METRICS_TOKEN && parsed.data.METRICS_TOKEN.length < 24) throw new Error('METRICS_TOKEN must be at least 24 characters in production');
  }
  cached = parsed.data;
  return cached;
}
/**
 * Whether file storage can work. In production the local MinIO default (localhost:9000) means
 * nobody set S3_ENDPOINT yet: uploads, stock imports and renders would fail after a long retry.
 */
export function storageConfigured(cfg: Pick<AppConfig, 'NODE_ENV' | 'S3_ENDPOINT'>): boolean {
  if (cfg.NODE_ENV !== 'production') return true;
  try {
    const host = new URL(cfg.S3_ENDPOINT).hostname;
    return !['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  } catch {
    return false;
  }
}

export * from './crypto';
export { findRepoRoot, loadRootEnv } from './env-file';
