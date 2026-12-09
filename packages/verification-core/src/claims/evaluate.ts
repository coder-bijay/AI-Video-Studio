import type { ClaimStatus, EvidenceRelation, RiskLevel } from '@uvs/shared-types';
import { coverage, isNegated, numbersIn, splitSentences } from './text.js';

export type ClaimType = 'FACTUAL' | 'CREATIVE';

/** A source from a frozen research snapshot. Excerpts are verbatim page text. */
export interface EvidenceSource {
  id: string;
  site: string;
  status: 'OK' | 'STALE' | 'INACCESSIBLE' | 'BLOCKED' | 'NO_EVIDENCE';
  flagged: boolean;
  excerpts: string[];
}

export interface EvidenceMatch {
  sourceId: string;
  site: string;
  stance: EvidenceRelation;
  /** The exact sentence from the source; never paraphrased. */
  excerpt: string;
  score: number;
  stale: boolean;
  flagged: boolean;
}

export interface ClaimPolicy {
  minSourcesPerClaim: number;
  minIndependentSourcesHighRisk: number;
  humanReviewRiskLevels: readonly RiskLevel[];
}

export interface ClaimToEvaluate {
  text: string;
  type: ClaimType;
  riskLevel: RiskLevel;
}

export const VERIFICATION_POLICY_VERSION = 'verification-2026.12.1';

const SUPPORT_MIN = 0.75;
const CONTEXT_MIN = 0.45;

/**
 * Compare a claim with each source's quoted sentences (P06-BE-03). Lexical, deterministic and
 * explainable: a model's confidence is never treated as evidence. Best sentence per source wins;
 * a mismatch in numbers or negation on a closely matching sentence counts as a contradiction.
 */
export function matchEvidence(claim: string, sources: EvidenceSource[]): EvidenceMatch[] {
  const claimNums = numbersIn(claim);
  const claimNeg = isNegated(claim);
  const out: EvidenceMatch[] = [];
  for (const src of sources) {
    if (src.status !== 'OK' && src.status !== 'STALE') continue;
    let best: EvidenceMatch | null = null;
    for (const excerpt of src.excerpts) {
      for (const sentence of splitSentences(excerpt)) {
        const score = coverage(claim, sentence);
        if (score < CONTEXT_MIN) continue;
        const nums = numbersIn(sentence);
        // Every figure in the claim must be in the sentence. Sharing one number is not enough:
        // "KTM 250 … 35 PS" shares "250" with "KTM 250 … Power: 31 PS" and is still wrong.
        const missingNums = claimNums.filter((n) => !nums.includes(n));
        const numberConflict = missingNums.length > 0 && nums.some((n) => !claimNums.includes(n));
        const negationConflict = isNegated(sentence) !== claimNeg;
        const stance: EvidenceRelation =
          score >= 0.6 && (numberConflict || negationConflict)
            ? 'CONTRADICTS'
            : score >= SUPPORT_MIN && missingNums.length === 0
              ? 'SUPPORTS'
              : 'CONTEXT';
        const rank = (m: EvidenceMatch) =>
          (m.stance === 'SUPPORTS' ? 2 : m.stance === 'CONTRADICTS' ? 1 : 0) + m.score;
        const m: EvidenceMatch = {
          sourceId: src.id,
          site: src.site,
          stance,
          excerpt: sentence,
          score: Math.round(score * 100) / 100,
          stale: src.status === 'STALE',
          flagged: src.flagged,
        };
        if (!best || rank(m) > rank(best)) best = m;
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score);
}

export const requiredSources = (risk: RiskLevel, p: ClaimPolicy) =>
  risk === 'HIGH' || risk === 'CRITICAL'
    ? Math.max(p.minSourcesPerClaim, p.minIndependentSourcesHighRisk)
    : p.minSourcesPerClaim;

/** Turn evidence into a status under the category/risk policy (P06-BE-04, PRD §5.2). */
export function decideClaimStatus(
  claim: ClaimToEvaluate,
  matches: EvidenceMatch[],
  policy: ClaimPolicy,
): { status: ClaimStatus; reasons: string[] } {
  if (claim.type === 'CREATIVE')
    return { status: 'NOT_APPLICABLE', reasons: ['Creative element: no real-world assertion'] };
  const required = requiredSources(claim.riskLevel, policy);
  const usable = matches.filter((m) => !m.flagged);
  const supportSites = new Set(
    usable.filter((m) => m.stance === 'SUPPORTS' && !m.stale).map((m) => m.site),
  );
  const staleSupport = usable.filter((m) => m.stance === 'SUPPORTS' && m.stale).length;
  const contradictions = usable.filter((m) => m.stance === 'CONTRADICTS');
  const context = usable.filter((m) => m.stance === 'CONTEXT').length;
  const flaggedSupport = matches.filter((m) => m.flagged && m.stance === 'SUPPORTS').length;
  const n = (x: number) => String(x);

  if (contradictions.length && supportSites.size)
    return {
      status: 'NEEDS_HUMAN_REVIEW',
      reasons: [
        `Disputed: ${n(supportSites.size)} site(s) support and ${n(contradictions.length)} contradict`,
      ],
    };
  if (contradictions.length)
    return {
      status: 'CONTRADICTED',
      reasons: [`${n(contradictions.length)} source(s) conflict with this claim`],
    };
  if (supportSites.size >= required) {
    if (policy.humanReviewRiskLevels.includes(claim.riskLevel))
      return {
        status: 'NEEDS_HUMAN_REVIEW',
        reasons: [`${claim.riskLevel.toLowerCase()} risk claims need a human decision`],
      };
    return {
      status: 'VERIFIED',
      reasons: [`Supported by ${n(supportSites.size)} independent site(s); ${n(required)} needed`],
    };
  }
  if (!supportSites.size && staleSupport)
    return { status: 'OUTDATED', reasons: ['Only stale sources support this claim'] };
  if (supportSites.size || context)
    return {
      status: 'PARTIALLY_VERIFIED',
      reasons: [
        supportSites.size
          ? `Supported by ${n(supportSites.size)} independent site(s); ${n(required)} needed`
          : 'Sources only cover part of this claim',
      ],
    };
  if (flaggedSupport)
    return { status: 'NEEDS_HUMAN_REVIEW', reasons: ['Only flagged sources support this claim'] };
  return { status: 'UNVERIFIED', reasons: ['No supporting evidence in the research snapshot'] };
}

export function evaluateClaim(
  claim: ClaimToEvaluate,
  sources: EvidenceSource[],
  policy: ClaimPolicy,
) {
  const matches = claim.type === 'CREATIVE' ? [] : matchEvidence(claim.text, sources);
  return { matches, ...decideClaimStatus(claim, matches, policy) };
}
