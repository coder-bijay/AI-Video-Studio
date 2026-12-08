import { z } from 'zod';
import { idSchema, languageSchema, queuePayloadV1 } from './common.js';

export const generateScriptsSchema = z
  .strictObject({
    /** Defaults to the project's default language. The first language is written; others are translated from it. */
    languages: z
      .array(languageSchema)
      .min(1)
      .max(2)
      .refine((l) => new Set(l).size === l.length, { error: 'Languages must be different' })
      .optional(),
    instructions: z.string().trim().max(2000).default(''),
  })
  .default({ instructions: '' });
export type GenerateScripts = z.output<typeof generateScriptsSchema>;

/** Content is validated against the structured script schema in the API. */
export const editScriptVersionSchema = z.strictObject({
  content: z.record(z.string(), z.unknown()),
});
export type EditScriptVersion = z.output<typeof editScriptVersionSchema>;

export const scriptJobPayloadSchema = queuePayloadV1(
  z.object({
    contentItemId: idSchema,
    /** Rules context frozen when generation was requested. */
    contextSnapshotId: idSchema,
    languages: z.array(languageSchema).min(1).max(2),
    /** Null only on the fictional path, which needs no factual verification. */
    verificationSnapshotId: idSchema.nullable(),
    instructions: z.string().max(2000),
  }),
);
export type ScriptJobPayload = z.infer<typeof scriptJobPayloadSchema>;
