import { createHash } from 'node:crypto';

const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => [k, stable(x)]),
        )
      : v;

/** Same provider, model and inputs → same key, so a successful asset can be reused (P08-BE-06). */
export function generationKey(parts: Record<string, unknown>): string {
  return createHash('sha256')
    .update(JSON.stringify(stable(parts)))
    .digest('hex');
}
