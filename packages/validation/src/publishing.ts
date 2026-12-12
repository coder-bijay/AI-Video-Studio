import { z } from 'zod';
import { idSchema, paginationQuerySchema, queuePayloadV1 } from './common.js';
import { isValidTimeZone } from './time.js';

export const PUBLISH_JOBS = { publish: 'publishing.publish' } as const;
export const PUBLISH_STATUSES = [
  'SCHEDULED',
  'QUEUED',
  'UPLOADING',
  'PROCESSING',
  'PUBLISHED',
  'FAILED',
  'CANCELLED',
] as const;

const hashtag = z
  .string()
  .trim()
  .transform((t) => t.replace(/^#/, ''))
  .pipe(
    z
      .string()
      .min(1)
      .max(60)
      .regex(/^[\p{L}\p{M}\p{N}_]+$/u, { error: 'Hashtags use letters, numbers and _ only' }),
  );

/** Metadata for one destination. Platform-specific limits are checked by the API (P12-BE-02). */
export const destinationSchema = z.strictObject({
  socialAccountId: idSchema,
  title: z.string().trim().max(150).default(''),
  caption: z.string().trim().max(5000).default(''),
  hashtags: z
    .array(hashtag)
    .max(30)
    .default([])
    .transform((t) => [...new Set(t.map((x) => x.toLowerCase()))]),
  /** YouTube: public | unlisted | private. TikTok: one of the account's options (required). */
  privacy: z.string().trim().max(40).nullable().default(null),
  /** Instagram and TikTok cover frame, in seconds from the start. */
  coverTimeSec: z.number().min(0).max(3600).nullable().default(null),
  /** YouTube custom thumbnail (an image asset); defaults to the render's poster. */
  thumbnailAssetId: idSchema.nullable().default(null),
  madeForKids: z.boolean().default(false),
  /**
   * Send one of the revision's extra formats (an output preset key such as "landscape-1080")
   * instead of the main file. The approval covers every format of the revision.
   */
  format: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .nullable()
    .default(null),
});
export type Destination = z.output<typeof destinationSchema>;

export const scheduleSchema = z.strictObject({
  /** Wall-clock time in `timezone`, e.g. 2026-12-10T09:00. */
  localTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, {
    error: 'Use a local date and time like 2026-12-10T09:00',
  }),
  timezone: z.string().refine(isValidTimeZone, { error: 'Unknown time zone' }),
});

const publishBase = {
  revision: z.number().int().min(1),
  /** The checksum of the approved file the user is publishing (must match the approval). */
  checksum: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-f0-9]{64}$/, { error: 'A SHA-256 checksum is required' }),
  /** Final confirmation (AC-12.1): the client must send true after showing a summary. */
  confirm: z.literal(true, { error: 'Confirm the publish to continue' }),
  /** Repeat requests with the same key return the same jobs instead of posting again. */
  idempotencyKey: z.uuid({ error: 'idempotencyKey must be a UUID' }),
  destinations: z
    .array(destinationSchema)
    .min(1, { error: 'Choose at least one account' })
    .max(10)
    .refine((d) => new Set(d.map((x) => x.socialAccountId)).size === d.length, {
      error: 'Each account can appear once',
    }),
};

export const publishNowSchema = z.strictObject(publishBase);
export type PublishNow = z.output<typeof publishNowSchema>;
export const schedulePublishSchema = z.strictObject({ ...publishBase, schedule: scheduleSchema });
export type SchedulePublish = z.output<typeof schedulePublishSchema>;

export const listPublishJobsQuerySchema = paginationQuerySchema
  .extend({
    videoId: idSchema.optional(),
    contentItemId: idSchema.optional(),
    status: z.enum(PUBLISH_STATUSES).optional(),
    platform: z.enum(['YOUTUBE', 'INSTAGRAM', 'TIKTOK']).optional(),
    /**
     * Calendar range: posts scheduled or published in [from, to); posts with neither count from
     * when they were made. Both or neither, at most 62 days apart.
     */
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((q) => !q.from === !q.to, { error: 'Give both from and to', path: ['to'] })
  .refine(
    (q) => {
      if (!q.from || !q.to) return true;
      const span = Date.parse(q.to) - Date.parse(q.from);
      return span > 0 && span <= 62 * 86_400_000;
    },
    { error: 'to must be after from, at most 62 days later', path: ['to'] },
  );
export type ListPublishJobsQuery = z.output<typeof listPublishJobsQuerySchema>;

/** Queue payload: ids only. Tokens and metadata stay in the database. */
export const publishJobPayloadSchema = queuePayloadV1(
  z.object({ publishJobId: idSchema, attempt: z.number().int().min(0) }),
);
export type PublishJobPayload = z.infer<typeof publishJobPayloadSchema>;
