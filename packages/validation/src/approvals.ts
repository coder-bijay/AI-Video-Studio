import { z } from 'zod';

const checksumSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-f0-9]{64}$/, { error: 'A SHA-256 checksum is required' });

/** The reviewer confirms the exact file they watched by sending its checksum back. */
export const approveRevisionSchema = z.strictObject({
  checksum: checksumSchema,
  comment: z.string().trim().max(2000).default(''),
});
export type ApproveRevision = z.output<typeof approveRevisionSchema>;

export const rejectRevisionSchema = z.strictObject({
  checksum: checksumSchema,
  comment: z.string().trim().min(3, { error: 'Say what needs to change' }).max(2000),
});
export type RejectRevision = z.output<typeof rejectRevisionSchema>;

export const revisionParamSchema = z.coerce.number().int().min(1).max(1_000_000);
