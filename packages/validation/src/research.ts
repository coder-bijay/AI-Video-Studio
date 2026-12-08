import { z } from 'zod';
import { idSchema, queuePayloadV1 } from './common.js';
import { CONTENT_JOBS } from './chat.js';

export const SOURCE_ACTIONS = ['exclude', 'include', 'flag', 'unflag'] as const;
export type SourceAction = (typeof SOURCE_ACTIONS)[number];

/** Every curation decision needs a reason; it is kept in the source's audit trail. */
export const sourceActionSchema = z.object({
  action: z.enum(SOURCE_ACTIONS),
  reason: z
    .string()
    .trim()
    .min(3, { error: 'Give a short reason (at least 3 characters)' })
    .max(500),
});
export type SourceActionInput = z.output<typeof sourceActionSchema>;

export const startResearchSchema = z
  .object({
    /** Optional extra search terms the user wants covered. */
    extraQueries: z.array(z.string().trim().min(2).max(120)).max(3).default([]),
  })
  .default({ extraQueries: [] });
export type StartResearch = z.output<typeof startResearchSchema>;

export const researchJobPayloadSchema = queuePayloadV1(z.object({ reportId: idSchema }));
export type ResearchJobPayload = z.infer<typeof researchJobPayloadSchema>;

export const RESEARCH_JOB = CONTENT_JOBS.research;
