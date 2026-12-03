import { z } from 'zod';
import { LANGUAGES } from '@uvs/shared-types';

export { z };

export const idSchema = z.uuid();

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const languageSchema = z.enum(LANGUAGES);

/**
 * Envelope every queue payload must carry (PRD §13). Never put credentials or tokens here.
 * Bump `schemaVersion` on breaking payload changes; workers reject unknown versions.
 */
export const queueEnvelopeV1Schema = z.object({
  schemaVersion: z.literal(1),
  correlationId: z.string().min(1).max(128),
  ownerId: idSchema,
  entityId: z.string().min(1),
  generationJobId: idSchema.optional(),
});
export type QueueEnvelopeV1 = z.infer<typeof queueEnvelopeV1Schema>;

/** Build a versioned payload schema: envelope + job-specific `data`. */
export const queuePayloadV1 = <T extends z.ZodType>(data: T) =>
  queueEnvelopeV1Schema.extend({ data });
