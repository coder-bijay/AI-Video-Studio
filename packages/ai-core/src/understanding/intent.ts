import { CONTENT_CATEGORIES, CONTENT_TYPES, LANGUAGES, RISK_LEVELS } from '@uvs/shared-types';
import { z } from 'zod';

export const DELIVERABLES = [
  'SHORT_VIDEO',
  'LONG_VIDEO',
  'SCRIPT',
  'VOICEOVER',
  'THUMBNAIL',
  'CAPTIONS',
  'SOCIAL_POST',
] as const;

export const ENTITY_TYPES = [
  'PERSON',
  'ORGANIZATION',
  'PLACE',
  'PRODUCT',
  'SPECIES',
  'EVENT',
  'CONCEPT',
  'WORK',
  'OTHER',
] as const;

/** Signals that raise verification and review requirements downstream. */
export const RISK_SIGNALS = [
  'HEALTH_MEDICAL',
  'FINANCIAL',
  'LEGAL',
  'DANGEROUS_ACTIVITY',
  'POLITICAL',
  'MINORS',
  'REAL_PERSON',
  'PRODUCT_CLAIMS',
  'BREAKING_NEWS',
  'SENSITIVE_HISTORY',
] as const;
export type RiskSignal = (typeof RISK_SIGNALS)[number];

/**
 * Structured content request (PRD §4 steps 1-3). Every field is required (nullable where
 * unknown) so the schema works with strict structured-output modes.
 */
export const contentIntentSchema = z.strictObject({
  summary: z.string().max(600),
  topic: z.string().max(200),
  title: z.string().max(120),
  contentType: z.enum(CONTENT_TYPES),
  category: z.enum(CONTENT_CATEGORIES),
  entities: z
    .array(z.strictObject({ name: z.string().min(1).max(120), type: z.enum(ENTITY_TYPES) }))
    .max(20),
  audience: z.strictObject({
    description: z.string().max(200),
    ageMin: z.number().int().min(0).max(120).nullable(),
    ageMax: z.number().int().min(0).max(120).nullable(),
  }),
  language: z.enum(LANGUAGES),
  durationSec: z.number().int().min(10).max(600).nullable(),
  deliverables: z.array(z.enum(DELIVERABLES)).max(DELIVERABLES.length),
  riskLevel: z.enum(RISK_LEVELS),
  riskSignals: z.array(z.enum(RISK_SIGNALS)).max(RISK_SIGNALS.length),
  factualClaimsExpected: z.boolean(),
  needsClarification: z.boolean(),
  clarifyingQuestions: z.array(z.string().min(1).max(300)).max(5),
});
export type ContentIntent = z.infer<typeof contentIntentSchema>;
