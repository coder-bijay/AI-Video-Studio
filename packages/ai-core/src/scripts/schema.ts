import { MAX_SCENES, VIDEO_MODES } from '@uvs/shared-types';
import { z } from 'zod';

export const SCENE_KINDS = ['HOOK', 'INTRO', 'POINT', 'CTA', 'ENDING'] as const;
export const TRANSITIONS = ['CUT', 'FADE', 'SLIDE', 'ZOOM', 'NONE'] as const;
/** Short original sound effects, synthesized at render time (never sampled from anyone). */
export const SOUND_EFFECTS = [
  'WHOOSH',
  'POP',
  'CHIME',
  'DING',
  'SPARKLE',
  'DRUM',
  'MEOW',
  'CLAP',
] as const;
/** Colour treatments ("shades") applied to a scene's picture at render time. */
export const SHADES = ['NONE', 'WARM', 'COOL', 'VINTAGE', 'VIGNETTE', 'BRIGHT', 'DUSK'] as const;
export const SCRIPT_MUSIC_MOODS = [
  'NONE',
  'CALM',
  'UPBEAT',
  'PLAYFUL',
  'EPIC',
  'CORPORATE',
  'NURSERY',
] as const;
export type SoundEffect = (typeof SOUND_EFFECTS)[number];
export type Shade = (typeof SHADES)[number];
export type ScriptMusicMood = (typeof SCRIPT_MUSIC_MOODS)[number];

/** One timed scene. Order is the array order. Factual scenes must cite verified claim ids. */
export const sceneSchema = z.strictObject({
  kind: z.enum(SCENE_KINDS),
  narration: z.string().trim().min(1).max(1200),
  onScreenText: z.string().max(200),
  visualPrompt: z.string().max(800),
  motionPrompt: z.string().max(400),
  transition: z.enum(TRANSITIONS),
  durationSec: z.number().min(1).max(120),
  factual: z.boolean(),
  claimIds: z.array(z.string().max(64)).max(10),
  /** Who says the line (dialogue, rhymes); null for the narrator. */
  speaker: z.string().trim().max(40).nullable(),
  /** One of the user's own images or clips to show instead of a generated picture. */
  assetId: z.string().max(64).nullable(),
  /** Sound effect played as the scene starts. */
  sfx: z.enum(SOUND_EFFECTS).nullable(),
  shade: z.enum(SHADES).nullable(),
  /** Seconds into the user's clip where the scene starts; null picks its best part. */
  clipStartSec: z.number().min(0).max(3600).nullable().default(null),
  /** The title of the chapter this scene opens (long videos); null inside a chapter. */
  chapter: z.string().trim().max(80).nullable().default(null),
});
export type Scene = z.infer<typeof sceneSchema>;

/**
 * Models write hashtags loosely ("bedtime story", "#Kids-Songs"). One tag is "#" and its letters,
 * marks and digits: Devanagari vowel signs are marks (\p{M}), so "#बिरालो" keeps them.
 */
const cleanHashtag = (v: unknown) =>
  typeof v === 'string'
    ? `#${v
        .normalize('NFC')
        .replace(/[^\p{L}\p{M}\p{N}_]+/gu, '')
        .slice(0, 60)}`
    : v;

export const platformMetadataSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000),
  caption: z.string().max(2200),
  hashtags: z.preprocess(
    (v) => (Array.isArray(v) ? v.map(cleanHashtag).filter((t) => t !== '#') : v),
    z.array(z.string().regex(/^#[\p{L}\p{M}\p{N}_]{1,60}$/u)).max(30),
  ),
  thumbnailText: z.string().max(60),
});
export type PlatformMetadata = z.infer<typeof platformMetadataSchema>;

/** Structured script (PRD §6): hook, intro, key points, timed scenes, CTA, ending, metadata. */
export const scriptContentSchema = z.strictObject({
  language: z.enum(['en', 'ne']),
  title: z.string().trim().min(1).max(150),
  hook: z.string().max(500),
  intro: z.string().max(1000),
  keyPoints: z.array(z.string().max(300)).max(10),
  scenes: z.array(sceneSchema).min(1).max(MAX_SCENES),
  cta: z.string().max(300),
  ending: z.string().max(500),
  metadata: platformMetadataSchema,
  mode: z.enum(VIDEO_MODES),
  /** Original background music, synthesized at render time. */
  music: z.strictObject({
    mood: z.enum(SCRIPT_MUSIC_MOODS),
    bpm: z.number().int().min(60).max(180),
  }),
  /** Original characters (kids rhymes, dialogue). Never a copy of an existing character. */
  characters: z
    .array(z.strictObject({ name: z.string().max(60), description: z.string().max(300) }))
    .max(4),
  /** What the user could add or check: missing assets, a CTA, unverified statements. */
  suggestions: z.array(z.string().max(300)).max(12),
  /**
   * A/B hooks: up to 3 other opening lines for the HOOK scene, each from a different angle. The
   * user can swap one in, which saves a new version (checked again like any edit).
   */
  hookVariants: z.array(z.string().trim().min(1).max(500)).max(3).default([]),
  /** What a viewer should know or be able to do afterwards. Never spoken; part of the package. */
  learningGoals: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
});
export type ScriptContent = z.infer<typeof scriptContentSchema>;

export const totalDuration = (s: Pick<ScriptContent, 'scenes'>) =>
  Math.round(s.scenes.reduce((n, x) => n + x.durationSec, 0) * 10) / 10;

const SCENE_DEFAULTS = {
  speaker: null,
  assetId: null,
  sfx: null,
  shade: null,
  clipStartSec: null,
  chapter: null,
} as const;
const SCRIPT_DEFAULTS = {
  mode: 'IDEA',
  music: { mood: 'NONE', bpm: 100 },
  characters: [],
  suggestions: [],
  hookVariants: [],
  learningGoals: [],
} as const;

/**
 * Scripts stored before Phase 15 lack the newer fields; they read as having no music, effects,
 * shades or speakers, so they render exactly as before. Anything else is validated as usual.
 */
export function normalizeScriptContent(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const r = raw as Record<string, unknown>;
  return {
    ...SCRIPT_DEFAULTS,
    ...r,
    scenes: Array.isArray(r.scenes)
      ? r.scenes.map((sc: unknown) =>
          sc && typeof sc === 'object' && !Array.isArray(sc) ? { ...SCENE_DEFAULTS, ...sc } : sc,
        )
      : r.scenes,
  };
}

/** Parse stored or edited script content (normalized first). */
export const parseScriptContent = (raw: unknown) =>
  scriptContentSchema.safeParse(normalizeScriptContent(raw));
