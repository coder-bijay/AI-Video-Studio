import { z } from 'zod';

export const WATERMARK_POSITIONS = ['BOTTOM_RIGHT', 'BOTTOM_LEFT'] as const;
export type WatermarkPosition = (typeof WATERMARK_POSITIONS)[number];

/**
 * A small mark in a bottom corner for the whole video: a short text (a channel name) or one of
 * the owner's own images as a logo. It sits below the captions, at 70 % opacity.
 */
export const watermarkSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('TEXT'),
    text: z
      .string()
      .trim()
      .min(1, { error: 'Write the watermark text' })
      .max(40, { error: 'Too long (at most 40 characters)' }),
    position: z.enum(WATERMARK_POSITIONS).default('BOTTOM_RIGHT'),
  }),
  z.strictObject({
    kind: z.literal('LOGO'),
    /** One of the owner's ready images; checked by the API and again by the worker. */
    assetId: z.uuid(),
    position: z.enum(WATERMARK_POSITIONS).default('BOTTOM_RIGHT'),
  }),
]);
export type Watermark = z.output<typeof watermarkSchema>;
