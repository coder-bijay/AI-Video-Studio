import { CONTENT_CATEGORIES } from '@uvs/shared-types';
import { z } from 'zod';
import {
  modeAndBriefShape,
  refineModeAndBrief,
  videoBriefSchema,
  videoModeSchema,
} from './brief.js';
import { languageSchema, PROMPT_MAX, tooLong } from './common.js';
import { brandKitSchema } from './brand.js';
import { watermarkSchema } from './watermark.js';

export const PROJECT_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
export const CONTENT_ITEM_STATUSES = [
  'DRAFT',
  'CLASSIFYING',
  'NEEDS_CLARIFICATION',
  'RESEARCHING',
  'VERIFYING',
  'SCRIPTING',
  'PRODUCING',
  'IN_REVIEW',
  'APPROVED',
  'PUBLISHED',
  'ARCHIVED',
] as const;

export const categorySchema = z.enum(CONTENT_CATEGORIES);

const languagesSchema = z
  .array(languageSchema)
  .min(1, 'Pick at least one language')
  .max(5)
  .transform((l) => [...new Set(l)]);

/** Project-level defaults. Unknown keys are rejected so settings stay predictable. */
export const projectSettingsSchema = z
  .object({
    targetDurationSec: z.number().int().min(10).max(600).optional(),
    tone: z.string().max(200).optional(),
    customInstructions: z.string().max(4000).optional(),
    /** Used by every render of the project that does not choose its own (autopilot too). */
    watermark: watermarkSchema.nullable().optional(),
    /** The project's look: accent colour, caption style and end card. */
    brand: brandKitSchema.nullable().optional(),
  })
  .strict();

const projectFields = {
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().trim().max(2000),
  category: categorySchema,
  audienceProfileId: z.uuid().nullable(),
  defaultLanguage: languageSchema,
  languages: languagesSchema,
  visualStyle: z.string().trim().max(1000),
  settings: projectSettingsSchema,
};

const defaultLanguageIncluded = (p: { defaultLanguage?: string; languages?: string[] }) =>
  !p.defaultLanguage || !p.languages || p.languages.includes(p.defaultLanguage);

/** Strict, like content items: unknown fields (ownerId, status…) are refused with 400. */
export const createProjectSchema = z
  .strictObject({
    ...projectFields,
    description: projectFields.description.default(''),
    audienceProfileId: projectFields.audienceProfileId.default(null),
    defaultLanguage: projectFields.defaultLanguage.default('en'),
    languages: projectFields.languages.default(['en']),
    visualStyle: projectFields.visualStyle.default(''),
    settings: projectFields.settings.default({}),
  })
  .refine(defaultLanguageIncluded, {
    error: 'Default language must be one of the project languages',
    path: ['defaultLanguage'],
  });
export type CreateProjectInput = z.input<typeof createProjectSchema>;
export type CreateProject = z.output<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object(projectFields)
  .partial()
  .refine((p) => Object.keys(p).length > 0, { error: 'Nothing to update' })
  .refine(defaultLanguageIncluded, {
    error: 'Default language must be one of the project languages',
    path: ['defaultLanguage'],
  });
export type UpdateProject = z.output<typeof updateProjectSchema>;

export const listProjectsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(PROJECT_STATUSES).default('ACTIVE'),
  category: categorySchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListProjectsQuery = z.output<typeof listProjectsQuerySchema>;

/**
 * Strict: unknown fields such as contentType, status or riskLevel are refused, not silently
 * dropped. The understanding job sets those, never the client.
 */
export const createContentItemSchema = z
  .strictObject({
    title: z.string().trim().min(1, 'Title is required').max(200),
    prompt: z.string().trim().max(PROMPT_MAX, tooLong(PROMPT_MAX)).default(''),
    topic: z.string().trim().max(200).optional(),
    /** Defaults to the project's languages when omitted. */
    languages: languagesSchema.optional(),
    /** Defaults to the project's category when omitted. */
    category: categorySchema.optional(),
    /** Check facts against sources before the script (off by default). */
    factCheck: z.boolean().default(false),
    ...modeAndBriefShape,
  })
  .superRefine(refineModeAndBrief);
export type CreateContentItemInput = z.input<typeof createContentItemSchema>;

export const updateContentItemSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    prompt: z.string().trim().max(PROMPT_MAX, tooLong(PROMPT_MAX)),
    topic: z.string().trim().max(200).nullable(),
    languages: languagesSchema,
    category: categorySchema,
    mode: videoModeSchema,
    /** Replaces the whole brief; the mode's requirements are checked against the result. */
    brief: videoBriefSchema,
    factCheck: z.boolean(),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, { error: 'Nothing to update' });

export const listContentItemsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(CONTENT_ITEM_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

// Optional motorcycle extension
export const createMotorcycleSchema = z.object({
  make: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  year: z.number().int().min(1885).max(2100),
  variant: z.string().trim().max(120).default(''),
  projectId: z.uuid().nullable().default(null),
});

export const upsertSpecificationSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9_.-]+$/, 'Use lowercase letters, digits, _ . -'),
  value: z.string().trim().min(1).max(500),
  unit: z.string().trim().max(40).default(''),
  sourceUrl: z
    .url({ protocol: /^https?$/ })
    .nullable()
    .default(null),
});

export const linkMotorcycleSchema = z.object({ motorcycleId: z.uuid() });
