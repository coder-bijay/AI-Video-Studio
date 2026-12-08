import { z } from 'zod';

export const SCENE_KINDS = ['HOOK', 'INTRO', 'POINT', 'CTA', 'ENDING'] as const;
export const TRANSITIONS = ['CUT', 'FADE', 'SLIDE', 'ZOOM', 'NONE'] as const;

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
});
export type Scene = z.infer<typeof sceneSchema>;

export const platformMetadataSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  description: z.string().max(5000),
  caption: z.string().max(2200),
  hashtags: z.array(z.string().regex(/^#[\p{L}\p{N}_]{1,60}$/u)).max(30),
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
  scenes: z.array(sceneSchema).min(1).max(30),
  cta: z.string().max(300),
  ending: z.string().max(500),
  metadata: platformMetadataSchema,
});
export type ScriptContent = z.infer<typeof scriptContentSchema>;

export const totalDuration = (s: Pick<ScriptContent, 'scenes'>) =>
  Math.round(s.scenes.reduce((n, x) => n + x.durationSec, 0) * 10) / 10;
