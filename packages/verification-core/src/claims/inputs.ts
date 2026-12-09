import { z } from 'zod';
import { PLATFORM_RULES } from '../rules/platform.js';
import { contentHash } from '../rules/resolve.js';
import { resolvedRulesSchema } from '../rules/schema.js';
import type { ClaimPolicy, EvidenceSource } from './evaluate.js';

/**
 * Policy from a frozen context snapshot. A missing or malformed snapshot falls back to the
 * platform rules, which are the strictest baseline; it never loosens anything.
 */
export function policyFromContext(context: unknown): ClaimPolicy {
  const parsed = z
    .object({ rules: z.object({ verification: resolvedRulesSchema.shape.verification }) })
    .safeParse(context);
  const v = parsed.success ? parsed.data.rules.verification : PLATFORM_RULES.verification;
  return {
    minSourcesPerClaim: v.minSourcesPerClaim,
    minIndependentSourcesHighRisk: v.minIndependentSourcesHighRisk,
    humanReviewRiskLevels: v.humanReviewRiskLevels,
  };
}

const snapshotSourceSchema = z.object({
  id: z.string(),
  site: z.string(),
  status: z.enum(['OK', 'STALE', 'INACCESSIBLE', 'BLOCKED', 'NO_EVIDENCE']),
  flagged: z.boolean(),
  excerpts: z.array(z.string()),
});

/** Sources frozen in a research snapshot; malformed entries are dropped, never guessed. */
export function sourcesFromSnapshot(json: unknown): EvidenceSource[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((s) => {
    const r = snapshotSourceSchema.safeParse(s);
    return r.success ? [r.data] : [];
  });
}

/** Changes whenever any claim's revision, status, type or removal changes. */
export function claimsHash(
  claims: { id: string; revision: number; status: string; type: string; removed: boolean }[],
): string {
  return contentHash(
    [...claims]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, revision, status, type, removed }) => ({ id, revision, status, type, removed })),
  );
}
