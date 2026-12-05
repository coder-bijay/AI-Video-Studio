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
   * Text AI: gemini | openai | ollama | mock. Empty = gemini if GEMINI_API_KEY, else openai if OPENAI_API_KEY, else mock.
   * ollama = a free local model server (no key), only where Ollama runs.
   */
  AI_PROVIDER: z.enum(['', 'gemini', 'openai', 'ollama', 'mock']).default(''),
  /** AI_PROVIDER=ollama: model name and server (empty = llama3.2 at http://localhost:11434/v1). */
  OLLAMA_MODEL: z.string().optional().default(''),
  OLLAMA_BASE_URL: z.string().optional().default(''),
  /** Free key from Google AI Studio (aistudio.google.com); uses Gemini's OpenAI-compatible endpoint. */
  GEMINI_API_KEY: z.string().optional().default(''),
  /** Empty = gemini-3.5-flash-lite (free tier). */
  GEMINI_MODEL: z.string().optional().default(''),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  /** Any OpenAI-compatible API; empty = https://api.openai.com/v1 (validated by the provider factory). */
  OPENAI_BASE_URL: z.string().optional().default(''),
  /**
   * Narration: elevenlabs | macos | none. Empty = elevenlabs when ELEVENLABS_API_KEY is set, else none (silent).
   * macos = the free built-in `say` voices (child voice "Junior"), only where the workers run on a Mac.
   */
  VOICE_PROVIDER: z.enum(['', 'elevenlabs', 'macos', 'none']).default(''),
  ELEVENLABS_API_KEY: z.string().optional().default(''),
  ELEVENLABS_MODEL: z.string().default('eleven_multilingual_v2'),
  ELEVENLABS_BASE_URL: z.string().optional().default(''),
  OPENVERSE_BASE_URL: z.string().optional().default(''),
  /** Fact-check search: wikipedia | none. Empty = wikipedia when WIKIPEDIA_USER_AGENT is set, else none. */
  SEARCH_PROVIDER: z.enum(['', 'wikipedia', 'none']).default(''),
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
  OPENVERSE_USER_AGENT: z.string().optional().default(''),
  /** Phase 14 — malware scanning of uploads and stock imports (ClamAV, free). off | clamav. */
  MALWARE_SCAN: z.enum(['off', 'clamav']).default('off'),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  CONTENT_WORKER_CONCURRENCY: z.coerce.number().default(2),
  VERIFICATION_WORKER_CONCURRENCY: z.coerce.number().default(2),
  VIDEO_WORKER_CONCURRENCY: z.coerce.number().default(1),
  PUBLISH_WORKER_CONCURRENCY: z.coerce.number().default(2),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  TEMP_STORAGE_PATH: z.string().default('/tmp/universal-video'),
  /** drawtext fonts per script (no single Noto file covers Latin + Devanagari). */
  FONT_FILE: z.string().default('/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf'),
  FONT_FILE_DEVANAGARI: z.string().default('/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf'),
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
