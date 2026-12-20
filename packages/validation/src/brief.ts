import { findProtectedNames, VIDEO_MODES } from '@uvs/shared-types';
import { z } from 'zod';
import { PROMPT_MAX, tooLong } from './common.js';

export const videoModeSchema = z.enum(VIDEO_MODES);

/** Background music moods. AUTO picks one from the mode and tone; NONE means no music. */
export const MUSIC_MOODS = [
  'AUTO',
  'NONE',
  'CALM',
  'UPBEAT',
  'PLAYFUL',
  'EPIC',
  'CORPORATE',
  'NURSERY',
] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

const uuid = z.uuid();
const httpUrl = z.url({ protocol: /^https?$/, error: 'Use an http(s) link' }).max(500);

export const productSchema = z.strictObject({
  name: z.string().trim().min(1, { error: 'Name the product' }).max(120),
  brand: z.string().trim().max(80).default(''),
  /** What the user says about it. Factual ones are verified like any other claim. */
  highlights: z.array(z.string().trim().min(2).max(200)).max(8).default([]),
  /** Free text such as "from $4,999 (Dec 2026)"; shown with the date it was given. */
  price: z.string().trim().max(80).default(''),
  ctaUrl: httpUrl.nullable().default(null),
});
export type Product = z.output<typeof productSchema>;

/**
 * The user's brief (Phase 15). Everything is optional: an IDEA needs none of it. A reference link
 * is a *style* note only. It is never fetched, copied or imitated, and the video stays original.
 */
export const videoBriefSchema = z.strictObject({
  durationSec: z.number().int().min(10).max(600).nullable().default(null),
  /** The user's own script. BRIEF uses it as the backbone; EXACT_BRIEF uses it word for word. */
  script: z.string().trim().max(PROMPT_MAX, tooLong(PROMPT_MAX)).default(''),
  /** The user's steps or scenes, in order. */
  steps: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  /** The user's images or footage, in order of use. */
  assetIds: z.array(uuid).max(30).default([]),
  hook: z.string().trim().max(300).default(''),
  cta: z.string().trim().max(300).default(''),
  reference: z
    .strictObject({
      url: httpUrl.nullable().default(null),
      notes: z.string().trim().max(1000).default(''),
      /**
       * An uploaded reference video whose editing rhythm (cut lengths, pace) the new video follows
       * (P24-03). Only its measurements are used; its footage is never shown.
       */
      assetId: uuid.nullable().default(null),
    })
    .default({ url: null, notes: '', assetId: null }),
  product: productSchema.nullable().default(null),
  /** Kids rhymes: an original mascot. Left empty, one is invented for the topic. */
  character: z
    .strictObject({
      name: z.string().trim().min(1).max(60),
      description: z.string().trim().max(300).default(''),
    })
    .superRefine((c, ctx) => {
      const taken = findProtectedNames(`${c.name} ${c.description}`);
      if (taken.length)
        ctx.addIssue({
          code: 'custom',
          path: ['name'],
          message: `Use your own character: ${taken.join(', ')} belongs to someone else`,
        });
    })
    .nullable()
    .default(null),
  music: z.enum(MUSIC_MOODS).default('AUTO'),
  soundEffects: z.boolean().default(true),
  /** Run script → media → render without stopping. Verification and approval still wait for you. */
  autopilot: z.boolean().default(false),
  /** With autopilot: nothing starts before this time, so a list of videos can run one a day. */
  startAt: z.iso.datetime({ offset: true }).nullable().default(null),
});
export type VideoBrief = z.output<typeof videoBriefSchema>;
export type VideoBriefInput = z.input<typeof videoBriefSchema>;

export const EMPTY_BRIEF: VideoBrief = videoBriefSchema.parse({});

/** Mode-specific requirements, so a brief cannot promise what the mode needs but lacks. */
export function briefIssues(
  mode: (typeof VIDEO_MODES)[number],
  b: VideoBrief,
): { path: string[]; message: string }[] {
  const out: { path: string[]; message: string }[] = [];
  if (mode === 'EXACT_BRIEF' && !b.script)
    out.push({ path: ['brief', 'script'], message: 'Paste the script to follow exactly' });
  if (mode === 'FOOTAGE' && !b.assetIds.length)
    out.push({ path: ['brief', 'assetIds'], message: 'Choose at least one image or clip' });
  if (mode === 'PRODUCT' && !b.product)
    out.push({ path: ['brief', 'product'], message: 'Describe the product' });
  if (new Set(b.assetIds).size !== b.assetIds.length)
    out.push({ path: ['brief', 'assetIds'], message: 'Each asset can be used once' });
  return out;
}

/** Brief fields as sent by clients: mode plus brief, checked together. */
export const modeAndBriefShape = {
  mode: videoModeSchema.default('IDEA'),
  brief: videoBriefSchema.default(EMPTY_BRIEF),
};

export const refineModeAndBrief = (
  v: { mode: (typeof VIDEO_MODES)[number]; brief: VideoBrief },
  ctx: z.RefinementCtx,
) => {
  for (const i of briefIssues(v.mode, v.brief))
    ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
};
