import { ClaimStatus, ClaimType, ContentCategory, ContentType, EvidenceRelation, RiskLevel, SourceType } from '@avs/shared-types';

export const POLICY_VERSION = '2026.1';

/** Statuses that let a claim be used in a script (spec §5.2). */
export const ALLOWED_STATUSES: ReadonlySet<ClaimStatus> = new Set([ClaimStatus.VERIFIED, ClaimStatus.NOT_APPLICABLE]);

export interface GateClaim {
  id: string;
  text: string;
  type: ClaimType;
  status: ClaimStatus;
  mandatory: boolean;
  /** Claim was explicitly removed/reworded out of the script. */
  removed: boolean;
  riskLevel: RiskLevel;
  /** Whether a human decision is recorded for this claim. */
  hasHumanDecision: boolean;
}

export interface GateInput {
  contentType: ContentType;
  reportFinalized: boolean;
  snapshotId: string | null;
  claims: GateClaim[];
  /** Fictional/creative content must pass safety/originality/rights checks. */
  safetyChecksPassed: boolean;
  /**
   * Check facts against sources before the script (the item's setting; default here: on).
   * Off: no research is needed, the AI writes the facts itself; the safety review still applies.
   */
  factCheck?: boolean;
}

export interface GateBlocker {
  /** What has to happen: tick the safety review, lock the facts, or settle one claim. */
  kind: 'safety' | 'lock' | 'claim';
  claimId?: string;
  reason: string;
}

export interface GateResult {
  allowed: boolean;
  blockers: GateBlocker[];
  policyVersion: string;
}

/** What is wrong with a blocking claim, in plain words (the gate's reasons are shown to people). */
const STATUS_PROBLEM: Partial<Record<ClaimStatus, string>> = {
  [ClaimStatus.UNVERIFIED]: 'has no source yet',
  [ClaimStatus.PARTIALLY_VERIFIED]: 'is only partly backed by sources',
  [ClaimStatus.CONTRADICTED]: 'is contradicted by a source',
  [ClaimStatus.OUTDATED]: 'relies on sources that are too old',
  [ClaimStatus.NEEDS_HUMAN_REVIEW]: 'needs your decision',
};

/** Factual and mixed videos need sourced facts; fiction skips sourcing for invented events. */
export const needsFactualSupport = (t: ContentType) => t !== ContentType.FICTIONAL;

/**
 * Hard verification gate (spec §5.4). Enforced in the API service layer
 * before any script-generation job is enqueued, never only in the UI.
 */
export function evaluateScriptGate(input: GateInput): GateResult {
  const blockers: GateBlocker[] = [];

  if (!input.safetyChecksPassed) {
    blockers.push({ kind: 'safety', reason: 'Tick the safety review: confirm the video is safe, suits the audience, is original and you have the rights.' });
  }

  if (input.factCheck !== false && needsFactualSupport(input.contentType)) {
    if (!input.reportFinalized || !input.snapshotId) {
      blockers.push({ kind: 'lock', reason: 'Lock the checked facts (the script needs a finalized research report).' });
    }

    for (const c of input.claims) {
      if (c.removed) continue;
      if (c.type === ClaimType.CREATIVE) {
        if (c.status !== ClaimStatus.NOT_APPLICABLE && c.status !== ClaimStatus.VERIFIED) {
          blockers.push({ kind: 'claim', claimId: c.id, reason: `"${truncate(c.text)}" is a story element: mark it as not needing a source.` });
        }
        continue;
      }
      if (c.status === ClaimStatus.NEEDS_HUMAN_REVIEW && !c.hasHumanDecision) {
        blockers.push({ kind: 'claim', claimId: c.id, reason: `"${truncate(c.text)}" needs your decision: approve it, reword it or remove it.` });
        continue;
      }
      if (c.mandatory && !ALLOWED_STATUSES.has(c.status)) {
        blockers.push({
          kind: 'claim',
          claimId: c.id,
          reason: `"${truncate(c.text)}" ${STATUS_PROBLEM[c.status] ?? 'is not checked yet'}. Add a source that backs it, reword it, or remove it.`,
        });
      }
    }
    // Removing every fact must not open the gate: with no backed fact the writer would fill the
    // script with unchecked ones. A factual video needs at least one source-backed fact.
    const backed = input.claims.some((c) => !c.removed && c.type !== ClaimType.CREATIVE && ALLOWED_STATUSES.has(c.status));
    if (!backed && !blockers.some((b) => b.kind === 'claim')) {
      blockers.push({
        kind: 'claim',
        reason: 'No checked fact is left. A factual video needs at least one fact backed by a source: add a source to a fact, or find facts again.',
      });
    }
  }

  return { allowed: blockers.length === 0, blockers, policyVersion: POLICY_VERSION };
}

/** Source-count/diversity/freshness thresholds by risk & category (spec §5.3). */
export interface EvidenceThreshold {
  minSupportingSources: number;
  minIndependentPublishers: number;
  maxSourceAgeDays: number | null;
  requireHumanReview: boolean;
}

export function thresholdFor(risk: RiskLevel, category: ContentCategory, timeSensitive: boolean): EvidenceThreshold {
  const base: Record<RiskLevel, EvidenceThreshold> = {
    LOW: { minSupportingSources: 1, minIndependentPublishers: 1, maxSourceAgeDays: null, requireHumanReview: false },
    MEDIUM: { minSupportingSources: 2, minIndependentPublishers: 2, maxSourceAgeDays: null, requireHumanReview: false },
    HIGH: { minSupportingSources: 2, minIndependentPublishers: 2, maxSourceAgeDays: null, requireHumanReview: true },
  };
  const t = { ...base[risk] };
  if (category === ContentCategory.CHILDRENS_EDUCATION) {
    t.minIndependentPublishers = Math.max(t.minIndependentPublishers, 2);
  }
  if (timeSensitive || category === ContentCategory.PRODUCTS) {
    t.maxSourceAgeDays = risk === RiskLevel.HIGH ? 90 : 365;
  }
  return t;
}

export interface EvidenceItem {
  relation: EvidenceRelation;
  sourceType: SourceType;
  publisher: string;
  publishedAt: Date | null;
  accessible: boolean;
}

const CREDIBLE_TYPES: ReadonlySet<SourceType> = new Set([
  SourceType.PRIMARY,
  SourceType.OFFICIAL_DOCUMENTATION,
  SourceType.PEER_REVIEWED,
  SourceType.INSTITUTION,
  SourceType.REFERENCE,
  SourceType.NEWS,
]);

/**
 * Deterministic status decision from linked evidence. An AI confidence score
 * is deliberately not an input: confidence alone is not proof (spec §5).
 */
export function decideClaimStatus(claimType: ClaimType, evidence: EvidenceItem[], threshold: EvidenceThreshold, now: Date = new Date()): ClaimStatus {
  if (claimType === ClaimType.CREATIVE) return ClaimStatus.NOT_APPLICABLE;

  const usable = evidence.filter((e) => e.accessible && CREDIBLE_TYPES.has(e.sourceType));
  const contradicting = usable.filter((e) => e.relation === EvidenceRelation.CONTRADICTS);
  const supporting = usable.filter((e) => e.relation === EvidenceRelation.SUPPORTS);

  if (contradicting.length > 0 && supporting.length > 0) return ClaimStatus.NEEDS_HUMAN_REVIEW;
  if (contradicting.length > 0) return ClaimStatus.CONTRADICTED;
  if (supporting.length === 0) return ClaimStatus.UNVERIFIED;

  if (threshold.maxSourceAgeDays !== null) {
    const cutoff = now.getTime() - threshold.maxSourceAgeDays * 86_400_000;
    const fresh = supporting.filter((e) => e.publishedAt && e.publishedAt.getTime() >= cutoff);
    if (fresh.length === 0) return ClaimStatus.OUTDATED;
  }

  const publishers = new Set(supporting.map((e) => e.publisher.trim().toLowerCase()));
  if (supporting.length < threshold.minSupportingSources || publishers.size < threshold.minIndependentPublishers) {
    return ClaimStatus.PARTIALLY_VERIFIED;
  }
  if (threshold.requireHumanReview) return ClaimStatus.NEEDS_HUMAN_REVIEW;
  return ClaimStatus.VERIFIED;
}

/** Approval never transfers between revisions (spec §8). */
export function isPublishable(
  video: { revision: number; checksum: string | null },
  approval: { revision: number; checksum: string; decision: 'APPROVED' | 'REJECTED'; formatChecksums?: unknown } | null,
  /** An extra frame of this revision to post instead of the main file; its file must be the one approved. */
  format?: { preset: string; checksum: string } | null,
): { ok: boolean; reason?: string } {
  if (!video.checksum) return { ok: false, reason: 'Video has not finished rendering.' };
  if (!approval || approval.decision !== 'APPROVED') return { ok: false, reason: 'This revision is not approved.' };
  if (approval.revision !== video.revision || approval.checksum !== video.checksum) {
    return { ok: false, reason: 'Approval belongs to a different revision or media checksum.' };
  }
  if (format) {
    const approved = (approval.formatChecksums as Record<string, unknown> | null | undefined)?.[format.preset];
    if (approved !== format.checksum) return { ok: false, reason: `The ${format.preset} file was not part of this approval.` };
  }
  return { ok: true };
}

/** Normalize claim text for dedupe / change detection. */
export function normalizeClaim(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(s: string, n = 60) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
