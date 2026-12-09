'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { isActive, type Job } from '@/lib/jobs';

export type SourceStatus = 'OK' | 'STALE' | 'INACCESSIBLE' | 'BLOCKED' | 'NO_EVIDENCE';
export type ResearchStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
export type SourceAction = 'exclude' | 'include' | 'flag' | 'unflag';

export interface ResearchPlan {
  topic: string;
  queries: string[];
  minSources: number;
  minIndependentSites: number;
  maxSourceAgeDays: number | null;
  preferredSourceTypes: string[];
  preferredDomains: string[];
  riskLevel: string;
  rationale: string[];
}

export interface Source {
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
  httpStatus: number | null;
  status: SourceStatus;
  statusReason: string | null;
  excerpts: string[];
  query: string;
  provider: string;
  preferred: boolean;
  duplicates: string[];
  excluded: boolean;
  exclusionReason: string | null;
  flagged: boolean;
  flagReason: string | null;
}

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

export interface ResearchSnapshot {
  id: string;
  version: number;
  hash: string;
  summary: SnapshotSummary;
  createdAt: string;
}

export interface ResearchReport {
  id: string;
  contentItemId: string;
  status: ResearchStatus;
  topic: string;
  riskLevel: string;
  plan: ResearchPlan;
  summary: { total?: number; usable?: number; meetsPlan?: boolean; gaps?: string[] } | null;
  error: string | null;
  job: Job | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AuditEvent {
  id: string;
  action: 'EXCLUDE' | 'INCLUDE' | 'FLAG' | 'UNFLAG';
  reason: string;
  createdAt: string;
}

export const researchKeys = {
  list: (itemId: string) => ['content-items', itemId, 'research'] as const,
  detail: (id: string) => ['research-reports', id] as const,
  audit: (sourceId: string) => ['sources', sourceId, 'audit'] as const,
};

const running = (r: ResearchReport | undefined) =>
  !!r && (r.status === 'QUEUED' || r.status === 'RUNNING' || isActive(r.job));

export function useResearchReports(itemId: string) {
  return useQuery({
    queryKey: researchKeys.list(itemId),
    queryFn: () => api.get<ResearchReport[]>(`/content-items/${itemId}/research-reports`),
    refetchInterval: (q) => (q.state.data?.some(running) ? 5000 : false),
  });
}

export function useResearchReport(id: string | null) {
  return useQuery({
    queryKey: researchKeys.detail(id ?? ''),
    queryFn: () =>
      api.get<ResearchReport & { sources: Source[]; snapshots: ResearchSnapshot[] }>(
        `/research-reports/${id ?? ''}`,
      ),
    enabled: !!id,
    refetchInterval: (q) => (running(q.state.data) ? 5000 : false),
  });
}

export function useStartResearch(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { extraQueries: string[]; sourceUrls: string[] }) =>
      api.post<{ report: ResearchReport; job: Job }>(`/content-items/${itemId}/research`, input),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: researchKeys.list(itemId) });
      void qc.invalidateQueries({ queryKey: ['content-items', itemId] });
    },
  });
}

export function useSourceAction(reportId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { sourceId: string; action: SourceAction; reason: string }) =>
      api.post<Source>(`/sources/${v.sourceId}/actions`, { action: v.action, reason: v.reason }),
    onSuccess: (_s, v) => {
      void qc.invalidateQueries({ queryKey: researchKeys.detail(reportId) });
      void qc.invalidateQueries({ queryKey: researchKeys.audit(v.sourceId) });
    },
  });
}

export function useSourceAudit(sourceId: string, enabled: boolean) {
  return useQuery({
    queryKey: researchKeys.audit(sourceId),
    queryFn: () => api.get<AuditEvent[]>(`/sources/${sourceId}/audit`),
    enabled,
  });
}

export function useCreateSnapshot(reportId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ResearchSnapshot>(`/research-reports/${reportId}/snapshots`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: researchKeys.detail(reportId) }),
  });
}
