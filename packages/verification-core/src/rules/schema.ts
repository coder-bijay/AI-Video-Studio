import { RISK_LEVELS } from '@uvs/shared-types';
import { z } from 'zod';

export const VIOLENCE_LEVELS = ['none', 'mild', 'moderate'] as const;
export type ViolenceLevel = (typeof VIOLENCE_LEVELS)[number];

const shortText = (max: number) => z.string().trim().max(max);
const phraseList = z.array(z.string().trim().min(1).max(200)).max(200);

/**
 * The fully-resolved rules every generation runs under (PRD §14). Each leaf has a merge
 * strategy in `strategies.ts` that decides how later layers may change it.
 */
export const resolvedRulesSchema = z.object({
  safety: z.object({
    ageAppropriate: z.boolean(),
    maxViolence: z.enum(VIOLENCE_LEVELS),
    disallowedTopics: phraseList,
    requireOriginality: z.boolean(),
    requireRightsCheck: z.boolean(),
  }),
  verification: z.object({
    requireForFactual: z.boolean(),
    minSourcesPerClaim: z.number().int().min(1).max(10),
    minIndependentSourcesHighRisk: z.number().int().min(1).max(10),
    /** null means no freshness limit (the weakest setting). */
    maxSourceAgeDays: z.number().int().min(1).max(36_500).nullable(),
    humanReviewRiskLevels: z.array(z.enum(RISK_LEVELS)).max(4),
  }),
  disclosure: z.object({ aiGeneratedLabel: z.boolean() }),
  style: z.object({
    tone: shortText(200),
    readingLevel: shortText(100),
    callToAction: shortText(300),
    bannedPhrases: phraseList,
    customInstructions: shortText(4000),
  }),
});
export type ResolvedRules = z.infer<typeof resolvedRulesSchema>;

/** What a single layer (rule set version, audience, project override) may specify. */
export const rulesLayerSchema = z
  .object({
    safety: resolvedRulesSchema.shape.safety.partial().strict(),
    verification: resolvedRulesSchema.shape.verification.partial().strict(),
    disclosure: resolvedRulesSchema.shape.disclosure.partial().strict(),
    style: resolvedRulesSchema.shape.style.partial().strict(),
  })
  .partial()
  .strict();
export type RulesLayer = z.infer<typeof rulesLayerSchema>;
