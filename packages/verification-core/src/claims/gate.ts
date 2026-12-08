import type { ClaimStatus, ContentType } from '@uvs/shared-types';
import type { ClaimType } from './evaluate.js';

export interface GateClaim {
  id: string;
  text: string;
  type: ClaimType;
  status: ClaimStatus;
  removed: boolean;
  mandatory: boolean;
}

export interface GateIssue {
  code:
    | 'NO_RESEARCH'
    | 'NO_VERIFICATION'
    | 'STALE_VERIFICATION'
    | 'NO_CLAIMS'
    | 'CLAIM_NOT_VERIFIED'
    | 'CLAIM_NEEDS_REVIEW';
  message: string;
  claimId?: string;
  status?: ClaimStatus;
}

export interface GateResult {
  allowed: boolean;
  /** FICTIONAL skips factual sourcing; safety and rights checks still apply at script time. */
  path: 'FACTUAL' | 'FICTIONAL';
  issues: GateIssue[];
}

const label = (s: ClaimStatus) => {
  const t = s.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/**
 * The hard gate (PRD §5.4). Only VERIFIED or NOT_APPLICABLE claims may be asserted; removed
 * claims are not asserted. Every other mandatory factual claim blocks generation.
 */
export function evaluateGate(input: {
  contentType: ContentType | null;
  claims: GateClaim[];
}): GateResult {
  if (input.contentType === 'FICTIONAL') return { allowed: true, path: 'FICTIONAL', issues: [] };
  const issues: GateIssue[] = [];
  const active = input.claims.filter((c) => !c.removed);
  if (!active.some((c) => c.type === 'FACTUAL'))
    issues.push({ code: 'NO_CLAIMS', message: 'No factual claims have been verified yet' });
  for (const c of active) {
    if (!c.mandatory || c.status === 'VERIFIED' || c.status === 'NOT_APPLICABLE') continue;
    issues.push({
      code: c.status === 'NEEDS_HUMAN_REVIEW' ? 'CLAIM_NEEDS_REVIEW' : 'CLAIM_NOT_VERIFIED',
      message:
        c.status === 'NEEDS_HUMAN_REVIEW'
          ? `Needs a human decision: “${c.text}”`
          : `${label(c.status)}: “${c.text}” — correct, remove or reword it`,
      claimId: c.id,
      status: c.status,
    });
  }
  return { allowed: issues.length === 0, path: 'FACTUAL', issues };
}
