import { z } from 'zod';

/** Keywords accepted by strict structured-output modes; everything else is dropped. */
const KEEP = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'anyOf',
  'description',
  'minimum',
  'maximum',
]);

function prune(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(prune);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (!KEEP.has(k)) continue;
    // `properties` is a map of names → schemas, so prune its values, not its keys.
    out[k] =
      k === 'properties'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>).map(([n, s]) => [n, prune(s)]),
          )
        : prune(v);
  }
  return out;
}

/** JSON Schema for a Zod schema, reduced to what strict structured output supports. */
export const strictJsonSchema = (schema: z.ZodType): Record<string, unknown> =>
  prune(z.toJSONSchema(schema, { io: 'output', target: 'draft-2020-12' })) as Record<
    string,
    unknown
  >;
