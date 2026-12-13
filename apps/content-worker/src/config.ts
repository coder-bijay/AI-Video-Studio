import {
  baseEnvSchema,
  databaseEnvSchema,
  loadConfig,
  redisEnvSchema,
  workerEnvSchema,
  z,
} from '@uvs/config';

/** Blank lines copied from .env.example mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const workerConfigSchema = baseEnvSchema
  .extend(redisEnvSchema.shape)
  .extend(databaseEnvSchema.shape)
  .extend(workerEnvSchema.shape)
  .extend({
    CONTENT_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
    /** `mock` runs a keyless heuristic analyser for local development and tests. */
    /** The provider tried first; the others with a key follow it when it is busy or used up. */
    AI_PROVIDER: optional(z.enum(['openai', 'gemini', 'anthropic', 'mock'])),
    OPENAI_API_KEY: optional(z.string().min(1)),
    /** Free alternative to OpenAI (Google AI Studio key); tried after OpenAI. */
    GEMINI_API_KEY: optional(z.string().min(1)),
    // Web search for research (free plan available). Without it only Wikipedia is searched.
    BRAVE_SEARCH_API_KEY: optional(z.string().min(1)),
    GEMINI_MODEL: optional(z.string().min(1)),
    /** Comma-separated Gemini models tried in order (default: the free flash models). */
    GEMINI_MODELS: optional(z.string().min(1)),
    /** Claude, the last fallback. */
    ANTHROPIC_API_KEY: optional(z.string().min(1)),
    ANTHROPIC_MODEL: optional(z.string().min(1)),
    OPENAI_MODEL: optional(z.string().min(1)).transform((v) => v ?? 'gpt-5.4-mini'),
    OPENAI_BASE_URL: optional(z.url()),
    /** Per-page limits for research retrieval (untrusted URLs). */
    RESEARCH_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
    RESEARCH_MAX_PAGE_BYTES: z.coerce.number().int().min(10_000).max(10_000_000).default(2_000_000),
  })
  .transform((c, ctx) => {
    const AI_PROVIDER =
      c.AI_PROVIDER ??
      (c.OPENAI_API_KEY
        ? 'openai'
        : c.GEMINI_API_KEY
          ? 'gemini'
          : c.ANTHROPIC_API_KEY
            ? 'anthropic'
            : 'mock');
    if (AI_PROVIDER === 'mock' && c.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER'],
        message: 'the mock provider is not allowed in production',
      });
    }
    if (AI_PROVIDER === 'openai' && !c.OPENAI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENAI_API_KEY'],
        message: 'required when AI_PROVIDER=openai',
      });
    }
    if (AI_PROVIDER === 'gemini' && !c.GEMINI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'required when AI_PROVIDER=gemini',
      });
    }
    if (AI_PROVIDER === 'anthropic' && !c.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'required when AI_PROVIDER=anthropic',
      });
    }
    return { ...c, AI_PROVIDER };
  });

export type WorkerConfig = z.output<typeof workerConfigSchema>;

export const loadWorkerConfig = () => loadConfig(workerConfigSchema);
