import { MAX_SCENES } from '@uvs/shared-types';
import { z } from 'zod';
import { idSchema, paginationQuerySchema, queuePayloadV1 } from './common.js';
import { watermarkSchema } from './watermark.js';

export const VIDEO_JOBS = {
  media: 'video.media',
  render: 'video.render',
  analyse: 'video.analyse',
  short: 'video.short',
} as const;

/** Upload allowlist. The API also checks size caps per type and the file's real signature. */
export const UPLOAD_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/mpeg',
  'audio/wav',
  'video/mp4',
] as const;
export const ASSET_KINDS = ['AUDIO', 'IMAGE', 'VIDEO', 'SUBTITLE'] as const;
export const MEDIA_ROLES = ['VOICE', 'VISUAL', 'SUBTITLES'] as const;

const tagsSchema = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .min(1)
      .max(40)
      .regex(/^[\p{L}\p{M}\p{N} _-]+$/u, { error: 'Tags use letters, numbers, spaces, - and _' }),
  )
  .max(20)
  .transform((t) => [...new Set(t)]);
const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);

export const createUploadSchema = z.strictObject({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((f) => !/[\\/\0]/.test(f), { error: 'File names cannot contain slashes' }),
  mimeType: z.enum(UPLOAD_MIME_TYPES, { error: 'This file type is not supported' }),
  sizeBytes: z.number().int().positive(),
  projectId: idSchema.optional(),
  contentItemId: idSchema.optional(),
  title: z.string().trim().min(1).max(150).optional(),
  tags: tagsSchema.default([]),
  /** Who may use it and how. Uploaders confirm they have the rights. */
  license: z.string().trim().min(2).max(300),
  sourceUrl: httpUrl.optional(),
  attribution: z.string().trim().max(300).optional(),
});
export type CreateUpload = z.output<typeof createUploadSchema>;

export const confirmUploadSchema = z.strictObject({ assetId: idSchema });

export const listAssetsQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(ASSET_KINDS).optional(),
  origin: z.enum(['GENERATED', 'UPLOADED']).optional(),
  projectId: idSchema.optional(),
  contentItemId: idSchema.optional(),
  tag: z.string().trim().toLowerCase().max(40).optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListAssetsQuery = z.output<typeof listAssetsQuerySchema>;

export const updateAssetSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(150),
    tags: tagsSchema,
    license: z.string().trim().min(2).max(300),
    attribution: z.string().trim().max(300).nullable(),
    sourceUrl: httpUrl.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nothing to update' });
export type UpdateAsset = z.output<typeof updateAssetSchema>;

export const pronunciationSchema = z.strictObject({
  term: z.string().trim().min(1).max(80),
  say: z.string().trim().min(1).max(120),
});

const mediaOptions = {
  voiceId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,64}$/, { error: 'Choose a valid voice' }),
  speed: z.number().min(0.7).max(1.2).default(1),
  pronunciations: z.array(pronunciationSchema).max(50).default([]),
  include: z
    .strictObject({
      voice: z.boolean().default(true),
      images: z.boolean().default(true),
      subtitles: z.boolean().default(true),
    })
    .refine((i) => i.voice || i.images || i.subtitles, { error: 'Choose something to generate' })
    .default({ voice: true, images: true, subtitles: true }),
  /** Ignore matching assets from earlier runs and call the providers again. */
  regenerate: z.boolean().default(false),
};

export const generateMediaSchema = z.strictObject(mediaOptions);

/** Kids' voices from the provider's library, for the video's language. */
export const kidsVoicesQuerySchema = z.object({
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/)
    .default('en'),
});
export type KidsVoicesQuery = z.output<typeof kidsVoicesQuerySchema>;

/** Adds one voice from that list to the provider account. */
export const addKidsVoiceSchema = z.strictObject({
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/)
    .default('en'),
  voiceId: z.string().regex(/^[A-Za-z0-9]{8,64}$/),
  ownerPublicId: z.string().regex(/^[A-Za-z0-9]{8,128}$/),
});
export type AddKidsVoice = z.output<typeof addKidsVoiceSchema>;
export type GenerateMedia = z.output<typeof generateMediaSchema>;

export const selectMediaSchema = z.strictObject({ assetId: idSchema });

export const mediaJobPayloadSchema = queuePayloadV1(
  z.object({ scriptVersionId: idSchema, ...mediaOptions }),
);
export type MediaJobPayload = z.infer<typeof mediaJobPayloadSchema>;

/** Output presets (PRD §7: 9:16 1080×1920 30 fps by default; configurable). */
export const OUTPUT_PRESETS = {
  'portrait-1080': { width: 1080, height: 1920 },
  'portrait-720': { width: 720, height: 1280 },
  'portrait-480': { width: 480, height: 854 },
  'feed-1080': { width: 1080, height: 1350 },
  'square-1080': { width: 1080, height: 1080 },
  'landscape-1080': { width: 1920, height: 1080 },
  'landscape-720': { width: 1280, height: 720 },
  'landscape-480': { width: 854, height: 480 },
} as const;
export type OutputPreset = keyof typeof OUTPUT_PRESETS;

/** What each preset is called in the app. Only sizes the renderer really produces are offered. */
export const OUTPUT_PRESET_LABELS: Record<OutputPreset, string> = {
  'portrait-1080': 'Vertical 9:16 · 1080×1920',
  'portrait-720': 'Vertical 9:16 · 720×1280',
  'portrait-480': 'Vertical 9:16 · 480×854',
  'feed-1080': 'Portrait 4:5 · 1080×1350',
  'square-1080': 'Square 1:1 · 1080×1080',
  'landscape-1080': 'Landscape 16:9 · 1920×1080',
  'landscape-720': 'Landscape 16:9 · 1280×720',
  'landscape-480': 'Landscape 16:9 · 854×480',
};

/**
 * Where a video is going, and the frame each place wants. Choosing several platforms renders the
 * first one's frame as the main file and each other frame once, as extra formats of the same
 * revision, approved together.
 */
export const PLATFORM_TARGETS = {
  YOUTUBE: { label: 'YouTube video', preset: 'landscape-1080' },
  YOUTUBE_SHORTS: { label: 'YouTube Shorts', preset: 'portrait-1080' },
  TIKTOK: { label: 'TikTok', preset: 'portrait-1080' },
  INSTAGRAM_REELS: { label: 'Instagram Reels', preset: 'portrait-1080' },
  INSTAGRAM_STORIES: { label: 'Instagram Stories', preset: 'portrait-1080' },
  INSTAGRAM_FEED: { label: 'Instagram feed', preset: 'feed-1080' },
  FACEBOOK: { label: 'Facebook', preset: 'square-1080' },
} as const satisfies Record<string, { label: string; preset: OutputPreset }>;
export type PlatformTarget = keyof typeof PLATFORM_TARGETS;

/** The 1080p frame for a measured aspect ratio (from a reference video), if there is one. */
export function presetForAspect(aspect: string): OutputPreset | null {
  const map: Partial<Record<string, OutputPreset>> = {
    '9:16': 'portrait-1080',
    '16:9': 'landscape-1080',
    '1:1': 'square-1080',
    '4:5': 'feed-1080',
  };
  return map[aspect] ?? null;
}

/** The main frame and the extra frames that cover every chosen platform, without repeats. */
export function formatsForPlatforms(targets: readonly PlatformTarget[]): {
  output: OutputPreset;
  extraOutputs: OutputPreset[];
} | null {
  const presets = [...new Set(targets.map((t) => PLATFORM_TARGETS[t].preset as OutputPreset))];
  const [output, ...extraOutputs] = presets;
  return output ? { output, extraOutputs } : null;
}
export const RENDER_MODES = ['TEMPLATE', 'AI_ANIMATION', 'HYBRID'] as const;
export const SCENE_MODES = ['TEMPLATE', 'AI_ANIMATION'] as const;

const outputPreset = z.enum(Object.keys(OUTPUT_PRESETS) as [OutputPreset, ...OutputPreset[]]);

export const renderVideoSchema = z
  .strictObject({
    mode: z.enum(RENDER_MODES).default('TEMPLATE'),
    /** HYBRID only: the mode of each scene, in order. */
    sceneModes: z.array(z.enum(SCENE_MODES)).min(1).max(MAX_SCENES).optional(),
    output: outputPreset.default('portrait-1080'),
    /**
     * More formats of the same revision, rendered in the same job and approved together with the
     * main file (for example a 16:9 YouTube cut next to a 9:16 Short).
     */
    extraOutputs: z.array(outputPreset).max(3).default([]),
    fps: z.union([z.literal(24), z.literal(25), z.literal(30)]).default(30),
    burnSubtitles: z.boolean().default(true),
    /** Burned-in captions light up word by word as they are spoken. */
    highlightWords: z.boolean().default(true),
    showTitle: z.boolean().default(true),
    /** Play the script's original background music, if it has any. */
    music: z.boolean().default(true),
    /** Music level under the voice, 0–1. */
    musicVolume: z.number().min(0).max(1).default(0.35),
    /** Play the script's sound effects at scene starts. */
    soundEffects: z.boolean().default(true),
    /**
     * Kids rhymes only: sing the narration on the beat over an original nursery backing, with
     * karaoke lyrics, instead of reading it (song mode). Music and effects come with the song.
     */
    song: z.boolean().default(false),
    /** Left out: the project's default watermark, if any. `null`: no watermark. */
    watermark: watermarkSchema.nullable().optional(),
  })
  .refine((r) => !r.extraOutputs.includes(r.output), {
    error: 'The main format is already rendered; choose different extra formats',
    path: ['extraOutputs'],
  })
  .refine((r) => new Set(r.extraOutputs).size === r.extraOutputs.length, {
    error: 'Each extra format can be chosen once',
    path: ['extraOutputs'],
  });
export type RenderVideo = z.output<typeof renderVideoSchema>;

export const renderJobPayloadSchema = queuePayloadV1(z.object({ videoId: idSchema }));
export type RenderJobPayload = z.infer<typeof renderJobPayloadSchema>;

/** A Short from whole scenes of a finished video; scene numbers count from 1, as people see them. */
export const createShortSchema = z
  .strictObject({
    fromScene: z.number().int().min(1).max(200),
    toScene: z.number().int().min(1).max(200),
    /** Banner at the top of the Short; empty for none. */
    title: z.string().trim().max(60).default(''),
  })
  .refine((s) => s.toScene >= s.fromScene, {
    error: 'The last scene must not come before the first',
    path: ['toScene'],
  });
export type CreateShort = z.output<typeof createShortSchema>;

export const shortJobPayloadSchema = queuePayloadV1(z.object({ shortId: idSchema }));
export type ShortJobPayload = z.infer<typeof shortJobPayloadSchema>;

/**
 * A reference video's editing rhythm (P24-03): length, frame and where it cuts. Measured by the
 * video worker and kept in the asset's metadata. The reference's footage is never reused.
 */
export const videoRhythmSchema = z.object({
  durationSec: z.number().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().nonnegative(),
  aspect: z.string().max(20),
  cuts: z.array(z.number().nonnegative()).max(2000),
  shotLengths: z.array(z.number().positive()).min(1).max(2000),
  avgShotSec: z.number().positive(),
  medianShotSec: z.number().positive(),
  pace: z.enum(['FAST', 'MEDIUM', 'SLOW']),
  analysedSec: z.number().positive(),
});
export type VideoRhythmView = z.infer<typeof videoRhythmSchema>;

export const RHYTHM_STATUSES = ['PENDING', 'READY', 'FAILED'] as const;
export type RhythmStatus = (typeof RHYTHM_STATUSES)[number];

/** Where the analysis is kept inside `Asset.metadata`. */
export const assetRhythmMetaSchema = z.object({
  rhythmStatus: z.enum(RHYTHM_STATUSES).optional(),
  rhythm: videoRhythmSchema.optional(),
  rhythmError: z.string().max(300).optional(),
});

/** Reads an asset's analysis, ignoring anything malformed. */
export function rhythmOf(metadata: unknown): {
  status: RhythmStatus | null;
  rhythm: VideoRhythmView | null;
  error: string | null;
} {
  const m = assetRhythmMetaSchema.safeParse(metadata ?? {});
  if (!m.success) return { status: null, rhythm: null, error: null };
  return {
    status: m.data.rhythmStatus ?? null,
    rhythm: m.data.rhythm ?? null,
    error: m.data.rhythmError ?? null,
  };
}

export const analyseJobPayloadSchema = queuePayloadV1(z.object({ assetId: idSchema }));
export type AnalyseJobPayload = z.infer<typeof analyseJobPayloadSchema>;
