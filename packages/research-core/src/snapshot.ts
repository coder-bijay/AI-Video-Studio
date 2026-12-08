import { createHash } from 'node:crypto';
import type { ResearchPlan } from './plan.js';
import type { SourceStatus } from './pipeline.js';

/** A stored source as the snapshot needs it (dates as ISO strings). */
export interface SnapshotSourceInput {
  id: string;
  url: string;
  finalUrl: string | null;
  site: string;
  title: string | null;
  publisher: string | null;
  author: string | null;
  publishedAt: string | null;
  modifiedAt: string | null;
  retrievedAt: string;
  fingerprint: string;
  contentHash: string | null;
  status: SourceStatus;
  excerpts: string[];
  preferred: boolean;
  excluded: boolean;
  flagged: boolean;
  flagReason: string | null;
}

export type SnapshotSource = Omit<SnapshotSourceInput, 'excluded'>;

export interface SnapshotSummary {
  usable: number;
  independentSites: number;
  minSources: number;
  minIndependentSites: number;
  meetsPlan: boolean;
  gaps: string[];
  excluded: number;
  flagged: number;
}

const USABLE: ReadonlySet<SourceStatus> = new Set(['OK', 'STALE']);

/**
 * Freeze the sources verification may use: excluded sources and ones without evidence are left
 * out; stale and flagged sources are kept but marked so verification can weigh them.
 * Thresholds count only fresh (OK), unflagged sources.
 */
export function buildResearchSnapshot(
  plan: Pick<ResearchPlan, 'minSources' | 'minIndependentSites'>,
  input: SnapshotSourceInput[],
): { sources: SnapshotSource[]; summary: SnapshotSummary; hash: string } {
  const kept = input
    .filter((s) => !s.excluded && USABLE.has(s.status) && s.excerpts.length > 0)
    .sort((a, b) => a.fingerprint.localeCompare(b.fingerprint))
    .map(({ excluded: _e, ...rest }) => rest);
  const counted = kept.filter((s) => s.status === 'OK' && !s.flagged);
  const sites = new Set(counted.map((s) => s.site)).size;
  const gaps: string[] = [];
  if (counted.length < plan.minSources)
    gaps.push(`Only ${String(counted.length)} usable source(s); ${String(plan.minSources)} needed`);
  if (sites < plan.minIndependentSites)
    gaps.push(
      `Only ${String(sites)} independent site(s); ${String(plan.minIndependentSites)} needed`,
    );
  const summary: SnapshotSummary = {
    usable: counted.length,
    independentSites: sites,
    minSources: plan.minSources,
    minIndependentSites: plan.minIndependentSites,
    meetsPlan: gaps.length === 0,
    gaps,
    excluded: input.filter((s) => s.excluded).length,
    flagged: input.filter((s) => s.flagged && !s.excluded).length,
  };
  const hash = createHash('sha256')
    .update(JSON.stringify({ sources: kept, summary }))
    .digest('hex');
  return { sources: kept, summary, hash };
}
