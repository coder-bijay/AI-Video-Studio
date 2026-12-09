import { z } from 'zod';

export const CAPTION_STYLES = ['OUTLINE', 'BOX', 'ACCENT'] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

export const CAPTION_STYLE_LABELS: Record<CaptionStyle, string> = {
  OUTLINE: 'White with an outline',
  BOX: 'White on a dark box',
  ACCENT: 'Accent colour with an outline',
};

/** The thumbnail's warm yellow, used when a project has no brand kit. */
export const DEFAULT_ACCENT = '#FFF040';

/**
 * A project's look, used by every render of the project (autopilot too): an accent colour for the
 * title, the end card and the thumbnail headline, how captions are drawn, and an optional end card
 * (for example "Follow for more") over the last seconds of the video.
 */
export const brandKitSchema = z.strictObject({
  accentColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, { error: 'Use a colour like #FFD400' })
    .transform((c) => c.toUpperCase())
    .default(DEFAULT_ACCENT),
  captionStyle: z.enum(CAPTION_STYLES).default('OUTLINE'),
  endCard: z.string().trim().max(60, { error: 'Too long (at most 60 characters)' }).default(''),
});
export type BrandKit = z.output<typeof brandKitSchema>;
export type BrandKitInput = z.input<typeof brandKitSchema>;
