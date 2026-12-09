import { z } from 'zod';
import { LANGUAGES } from '@uvs/shared-types';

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

/** Longest prompt or pasted script we accept, so a whole script with its steps fits in one go. */
export const PROMPT_MAX = 20_000;

const FIELD_NAMES: Record<string, string> = {
  content: 'Message',
  prompt: 'Idea',
  title: 'Title',
  'brief.script': 'Script',
  'brief.steps': 'Steps',
  'brief.hook': 'Hook',
  'brief.cta': 'Call to action',
  'brief.assetIds': 'Assets',
  'brief.durationSec': 'Length',
  durationSec: 'Length',
};

const label = (path: string) => {
  const known = FIELD_NAMES[path] ?? FIELD_NAMES[path.replace(/\.\d+$/, '')];
  if (known) return known;
  const last =
    path
      .split('.')
      .filter((p) => !/^\d+$/.test(p))
      .pop() ?? '';
  const words = last.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** One plain sentence per problem, e.g. "Script: Too long (at most 20,000 characters)". */
export function readableIssues(issues: readonly { path: string; message: string }[]): string {
  if (!issues.length) return 'Some details are not right';
  const lines = issues.slice(0, 3).map((i) => {
    const name = label(i.path);
    return name ? `${name}: ${i.message}` : i.message;
  });
  const more = issues.length > 3 ? ` (and ${String(issues.length - 3)} more)` : '';
  return lines.join('. ') + more;
}

/** Zod's own wording for length limits is technical; say it plainly. */
export const tooLong = (max: number) => ({
  error: `Too long (at most ${max.toLocaleString('en-US')} characters)`,
});
