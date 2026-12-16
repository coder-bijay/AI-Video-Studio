'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
// Type-only: scripts are generated in the content worker, never in the browser.
import type { Scene, ScriptContent } from '@uvs/ai-core';
import type { Language } from '@uvs/shared-types';
import { api } from '@/lib/api';
import { isActive, type Job } from '@/lib/jobs';

export type { Scene, ScriptContent };

export interface VersionSummary {
  id: string;
  scriptId: string;
  version: number;
  language: Language;
  origin: 'GENERATED' | 'TRANSLATED' | 'EDITED';
  parentVersionId: string | null;
  traceable: boolean;
  needsReview: boolean;
  durationSec: number;
  claimIds: string[];
  verificationSnapshotId: string | null;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

export interface ScriptIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  scene?: number;
  claimId?: string;
}

export interface VersionView extends VersionSummary {
  content: ScriptContent;
  contentHash: string;
  contextHash: string | null;
  issues: ScriptIssue[];
  notes: string[];
}

export interface ScriptSummary {
  id: string;
  language: Language;
  latestVersion: number;
  latest: VersionSummary | null;
}

export const scriptKeys = {
  list: (itemId: string) => ['content-items', itemId, 'scripts'] as const,
  versions: (scriptId: string) => ['scripts', scriptId, 'versions'] as const,
  version: (id: string) => ['script-versions', id] as const,
};

export function useScripts(itemId: string) {
  return useQuery({
    queryKey: scriptKeys.list(itemId),
    queryFn: () =>
      api.get<{ scripts: ScriptSummary[]; job: Job | null }>(`/content-items/${itemId}/scripts`),
    refetchInterval: (q) => (isActive(q.state.data?.job) ? 5000 : false),
  });
}

export function useVersions(scriptId: string | null) {
  return useQuery({
    queryKey: scriptKeys.versions(scriptId ?? ''),
    queryFn: () => api.get<VersionSummary[]>(`/scripts/${scriptId ?? ''}/versions`),
    enabled: !!scriptId,
  });
}

export function useVersion(id: string | null) {
  return useQuery({
    queryKey: scriptKeys.version(id ?? ''),
    queryFn: () => api.get<VersionView>(`/script-versions/${id ?? ''}`),
    enabled: !!id,
    staleTime: Infinity, // versions are immutable
  });
}

export function useGenerateScripts(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { languages: Language[]; instructions: string }) =>
      api.post<{ job: Job }>(`/content-items/${itemId}/scripts/generate`, v),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: scriptKeys.list(itemId) });
      void qc.invalidateQueries({ queryKey: ['content-items', itemId, 'gate'] });
    },
  });
}

/** Stops a script that is waiting or being written, so it can be started again. */
export function useCancelScriptJob(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.post<Job>(`/jobs/${jobId}/cancel`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: scriptKeys.list(itemId) });
    },
  });
}

export function useSaveVersion(itemId: string, scriptId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { fromId: string; content: ScriptContent }) =>
      api.patch<VersionView>(`/script-versions/${v.fromId}`, { content: v.content }),
    onSuccess: (created) => {
      qc.setQueryData(scriptKeys.version(created.id), created);
      void qc.invalidateQueries({ queryKey: scriptKeys.versions(scriptId) });
      void qc.invalidateQueries({ queryKey: scriptKeys.list(itemId) });
    },
  });
}
