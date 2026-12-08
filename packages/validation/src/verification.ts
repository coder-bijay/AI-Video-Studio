import { z } from 'zod';
import { idSchema, queuePayloadV1 } from './common.js';

/** Queue job names on the verification queue. */
export const VERIFICATION_JOBS = { run: 'verification.run' } as const;

export const verificationJobPayloadSchema = queuePayloadV1(
  z.object({ reportId: idSchema, researchSnapshotId: idSchema }),
);
export type VerificationJobPayload = z.infer<typeof verificationJobPayloadSchema>;

export const CLAIM_TYPES = ['FACTUAL', 'CREATIVE'] as const;
const claimText = z
  .string()
  .trim()
  .min(8, { error: 'A claim needs at least 8 characters' })
  .max(500);

export const addClaimSchema = z.object({
  text: claimText,
  type: z.enum(CLAIM_TYPES).default('FACTUAL'),
});
export type AddClaim = z.output<typeof addClaimSchema>;

export const updateClaimSchema = z
  .object({ text: claimText.optional(), type: z.enum(CLAIM_TYPES).optional() })
  .refine((v) => v.text !== undefined || v.type !== undefined, {
    error: 'Change the text or the type',
  });
export type UpdateClaim = z.output<typeof updateClaimSchema>;

export const REVIEW_DECISIONS = ['APPROVE', 'REJECT', 'REMOVE', 'RESTORE'] as const;
export const reviewClaimSchema = z.object({
  decision: z.enum(REVIEW_DECISIONS),
  rationale: z
    .string()
    .trim()
    .min(10, { error: 'Explain the decision (at least 10 characters)' })
    .max(1000),
});
export type ReviewClaim = z.output<typeof reviewClaimSchema>;
