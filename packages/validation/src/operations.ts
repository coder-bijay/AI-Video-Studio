import { z } from 'zod';

/** Look-back window for usage and metrics, in days. */
export const daysQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});
export type DaysQuery = z.output<typeof daysQuerySchema>;

export const QUEUE_KEYS = ['content', 'verification', 'video', 'render', 'publishing'] as const;
export const queueKeySchema = z.enum(QUEUE_KEYS);
/** BullMQ's numeric job ids for dead letters. */
export const deadLetterIdSchema = z.string().regex(/^\d{1,20}$/, { error: 'Unknown dead letter' });
