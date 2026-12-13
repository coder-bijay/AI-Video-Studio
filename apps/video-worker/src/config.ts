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

/** Blank lines copied from .env.example mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const workerConfigSchema = baseEnvSchema
  .extend(redisEnvSchema.shape)
  .extend(databaseEnvSchema.shape)
  .extend(optionalS3EnvSchema.shape)
  .extend(fileLinkEnvSchema.shape)
  .extend(workerEnvSchema.shape)
  .extend({
    VIDEO_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(1),
    /** Renders run on their own queue, beside the short steps, with their own job limit. */
    RENDER_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
    /**
     * Without keys: free providers in production (espeak-ng voice, in-house original illustrations), deterministic
     * mocks in development.
     */
    ELEVENLABS_API_KEY: optional(z.string().min(1)),
    ELEVENLABS_MODEL: optional(z.string().min(1)),
    // `openverse` is still accepted from old settings and means `illustration`: no stock photos.
    IMAGE_PROVIDER: optional(z.enum(['openai', 'cloudflare', 'illustration', 'openverse'])),
    /** Deprecated: any value means the in-house illustrations (stock photos were removed). */
    STOCK_IMAGE_PROVIDER: optional(z.string()),
    VOICE_PROVIDER: optional(z.enum(['elevenlabs', 'azure', 'gemini', 'espeak'])),
    /**
     * Free natural Nepali voice for song mode: path to the Piper ne_NP voice (.onnx, with its
     * .onnx.json beside it) and the speaker (0-17). Unset: songs use espeak-ng.
     */
    NEPALI_VOICE_MODEL: optional(z.string().min(1)),
    NEPALI_VOICE_SPEAKER: z.coerce.number().int().min(0).max(17).default(13),
    /** General MIDI soundfont (.sf2) for song backings, played by fluidsynth. Unset: code-made instruments. */
    SONG_SOUNDFONT: optional(z.string().min(1)),
    /** Azure AI Speech, free F0 tier: natural Nepali and kids' voices. Needs AZURE_SPEECH_REGION. */
    AZURE_SPEECH_KEY: optional(z.string().min(1)),
    AZURE_SPEECH_REGION: optional(z.string().regex(/^[a-z0-9]+$/)),
    /** Natural Gemini voices with the AI Studio key (free tier: a few requests a day per model). */
    GEMINI_API_KEY: optional(z.string().min(1)),
    GEMINI_TTS_MODELS: optional(z.string().min(1)),
    IMAGE_PROVIDER_API_KEY: optional(z.string().min(1)),
    IMAGE_MODEL: optional(z.string().min(1)),
    /** Free original pictures: FLUX.2 [klein] 4B on Cloudflare Workers AI (10,000 Neurons a day). */
    CLOUDFLARE_ACCOUNT_ID: optional(z.string().min(1)),
    CLOUDFLARE_API_TOKEN: optional(z.string().min(1)),
    /** House look added to every generated picture. Unset: a generic 3D cartoon for kids' videos. */
    IMAGE_STYLE: optional(z.string().min(1).max(400)),
    /**
     * Scene animation. `free`: living-picture clips made here with FFmpeg (no key, no cost).
     * `gemini`: Google's video model with GEMINI_API_KEY (paid tier only). `mock`: FFmpeg
     * stand-in (development only). Unset: template motion only.
     */
    MOTION_PROVIDER: optional(z.enum(['free', 'gemini', 'mock'])),
    /** Google video model for MOTION_PROVIDER=gemini. Unset: gemini-omni-1.2-flash. */
    GEMINI_VIDEO_MODEL: optional(z.string().min(1)),
    /** `360p` costs about a third of `720p` (the default). */
    GEMINI_VIDEO_RESOLUTION: optional(z.enum(['360p', '720p', '1080p'])),
    /** Scratch space for renders; each video gets its own folder, removed when the job ends. */
    TEMP_STORAGE_PATH: z.string().min(1).default('/tmp/universal-video'),
  })
  .superRefine((c, ctx) => {
    if (c.IMAGE_PROVIDER === 'cloudflare' && !(c.CLOUDFLARE_ACCOUNT_ID && c.CLOUDFLARE_API_TOKEN))
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDFLARE_API_TOKEN'],
        message: 'IMAGE_PROVIDER=cloudflare needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN',
      });
    if (c.MOTION_PROVIDER === 'gemini' && !c.GEMINI_API_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'MOTION_PROVIDER=gemini needs GEMINI_API_KEY',
      });
    if (c.NODE_ENV !== 'production') return;
    if (c.MOTION_PROVIDER === 'mock')
      ctx.addIssue({
        code: 'custom',
        path: ['MOTION_PROVIDER'],
        message: 'the mock is not allowed in production',
      });
  });

export type WorkerConfig = z.output<typeof workerConfigSchema>;

export const loadWorkerConfig = () => loadConfig(workerConfigSchema);
