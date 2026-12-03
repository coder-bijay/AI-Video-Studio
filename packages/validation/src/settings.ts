import { rulesLayerSchema } from '@uvs/verification-core';
import { z } from 'zod';
import { languageSchema } from './common.js';

export { rulesLayerSchema };

export const updateWorkspaceSettingsSchema = z
  .object({
    channelName: z.string().trim().max(120),
    channelDescription: z.string().trim().max(2000),
    defaultLanguage: languageSchema,
    defaultDurationSec: z.number().int().min(10).max(600),
    defaultVisualStyle: z.string().trim().max(1000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nothing to update' });

export const createRuleSetSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(''),
  rules: rulesLayerSchema.default({}),
  note: z.string().trim().max(500).default(''),
});

export const updateRuleSetSchema = z
  .object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { error: 'Nothing to update' });

export const createRuleSetVersionSchema = z.object({
  rules: rulesLayerSchema,
  note: z.string().trim().max(500).default(''),
  /** Activate the new version immediately (keeps the set active). */
  activate: z.boolean().default(false),
});

export const activateRuleSetSchema = z.object({ version: z.number().int().min(1) });

const audienceFields = z.object({
  ageMin: z.number().int().min(0).max(120).nullable().default(null),
  ageMax: z.number().int().min(0).max(120).nullable().default(null),
  readingLevel: z.string().trim().max(100).default(''),
  tone: z.string().trim().max(200).default(''),
  visualGuidance: z.string().trim().max(1000).default(''),
  safetyNotes: z.string().trim().max(2000).default(''),
  rules: rulesLayerSchema.default({}),
});

const ageOrder = (v: { ageMin: number | null; ageMax: number | null }) =>
  v.ageMin === null || v.ageMax === null || v.ageMin <= v.ageMax;

export const createAudienceProfileSchema = audienceFields
  .extend({ name: z.string().trim().min(1).max(120) })
  .refine(ageOrder, { error: 'Minimum age must not exceed maximum age', path: ['ageMax'] });

/** Editing an audience creates a new immutable version with the full definition. */
export const createAudienceVersionSchema = audienceFields
  .extend({ name: z.string().trim().min(1).max(120).optional() })
  .refine(ageOrder, { error: 'Minimum age must not exceed maximum age', path: ['ageMax'] });

export const putProjectOverrideSchema = z.object({
  override: rulesLayerSchema,
  note: z.string().trim().max(500).default(''),
});

export const createContextSnapshotSchema = z.object({
  purpose: z.string().trim().min(1).max(80),
  contentItemId: z.uuid().optional(),
});
