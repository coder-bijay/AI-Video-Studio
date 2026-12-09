'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Language } from '@uvs/shared-types';
// Type-only: the rules engine itself never ships to the browser.
import type { LayerRef, PolicyViolation, ResolvedRules, RulesLayer } from '@uvs/verification-core';
import { api } from '@/lib/api';

export type { LayerRef, PolicyViolation, ResolvedRules, RulesLayer };

export interface WorkspaceSettings {
  channelName: string;
  channelDescription: string;
  defaultLanguage: Language;
  defaultDurationSec: number;
  defaultVisualStyle: string;
  updatedAt: string;
}

export interface RuleSetVersion {
  id: string;
  version: number;
  rules: RulesLayer;
  note: string;
  createdAt: string;
}

export interface RuleSet {
  id: string;
  name: string;
  description: string;
  active: boolean;
  activeVersion: number | null;
  latestVersion: number;
  activatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  versions: RuleSetVersion[];
}

export interface AudienceVersion {
  id: string;
  version: number;
  ageMin: number | null;
  ageMax: number | null;
  readingLevel: string;
  tone: string;
  visualGuidance: string;
  safetyNotes: string;
  rules: RulesLayer;
  createdAt: string;
}

export interface Audience {
  id: string;
  name: string;
  latestVersion: number;
  archived: boolean;
  current: AudienceVersion | null;
  versions: AudienceVersion[];
  createdAt: string;
  updatedAt: string;
}

export type AudienceInput = Omit<AudienceVersion, 'id' | 'version' | 'createdAt'> & {
  name: string;
};

export interface ProjectOverride {
  id: string;
  version: number;
  override: RulesLayer;
  note: string;
  createdAt: string;
}

export interface ResolvedContext {
  projectId: string;
  platformVersion: string;
  rules: ResolvedRules;
  provenance: Record<string, LayerRef>;
  layers: LayerRef[];
  violations: PolicyViolation[];
  defaults: {
    channelName: string;
    language: Language;
    languages: Language[];
    durationSec: number;
    visualStyle: string;
    tone: string;
  };
  audience:
    (Omit<AudienceVersion, 'id' | 'rules' | 'createdAt'> & { id: string; name: string }) | null;
}

export const ruleKeys = {
  settings: ['settings', 'global'] as const,
  platform: ['settings', 'platform-policy'] as const,
  sets: ['content-rules'] as const,
  set: (id: string) => ['content-rules', id] as const,
  audiences: (archived: boolean) => ['audience-profiles', { archived }] as const,
  audiencesAll: ['audience-profiles'] as const,
  audience: (id: string) => ['audience-profiles', id] as const,
  project: (id: string) => ['projects', id, 'rules'] as const,
};

/** Rules, audiences or settings changed: every project's effective context may differ. */
const invalidateContexts = (qc: ReturnType<typeof useQueryClient>) =>
  qc.invalidateQueries({
    predicate: (q) => q.queryKey[0] === 'projects' && q.queryKey[2] === 'rules',
  });

export function useWorkspaceSettings() {
  return useQuery({
    queryKey: ruleKeys.settings,
    queryFn: () => api.get<WorkspaceSettings>('/settings/global'),
  });
}

export function useSaveWorkspaceSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<WorkspaceSettings>) =>
      api.patch<WorkspaceSettings>('/settings/global', input),
    onSuccess: (s) => {
      qc.setQueryData(ruleKeys.settings, s);
      void invalidateContexts(qc);
    },
  });
}

export function usePlatformPolicy() {
  return useQuery({
    queryKey: ruleKeys.platform,
    queryFn: () => api.get<{ version: string; rules: ResolvedRules }>('/settings/platform-policy'),
    staleTime: Infinity,
  });
}

export function useRuleSets() {
  return useQuery({ queryKey: ruleKeys.sets, queryFn: () => api.get<RuleSet[]>('/content-rules') });
}

export function useRuleSet(id: string) {
  return useQuery({
    queryKey: ruleKeys.set(id),
    queryFn: () => api.get<RuleSet>(`/content-rules/${id}`),
  });
}

function useRuleSetMutation<T>(fn: (input: T) => Promise<RuleSet>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (s) => {
      qc.setQueryData(ruleKeys.set(s.id), s);
      void qc.invalidateQueries({ queryKey: ruleKeys.sets, exact: true });
      void invalidateContexts(qc);
    },
  });
}

export const useCreateRuleSet = () =>
  useRuleSetMutation(
    (input: { name: string; description: string; rules: RulesLayer; note: string }) =>
      api.post<RuleSet>('/content-rules', input),
  );

export const useUpdateRuleSet = (id: string) =>
  useRuleSetMutation((input: { name?: string; description?: string }) =>
    api.patch<RuleSet>(`/content-rules/${id}`, input),
  );

export const useAddRuleSetVersion = (id: string) =>
  useRuleSetMutation((input: { rules: RulesLayer; note: string; activate: boolean }) =>
    api.post<RuleSet>(`/content-rules/${id}/versions`, input),
  );

export const useActivateRuleSet = (id: string) =>
  useRuleSetMutation((version: number | null) =>
    version === null
      ? api.post<RuleSet>(`/content-rules/${id}/deactivate`)
      : api.post<RuleSet>(`/content-rules/${id}/activate`, { version }),
  );

export function useAudiences(includeArchived = false) {
  return useQuery({
    queryKey: ruleKeys.audiences(includeArchived),
    queryFn: () =>
      api.get<Audience[]>(`/audience-profiles?includeArchived=${String(includeArchived)}`),
  });
}

export function useAudience(id: string) {
  return useQuery({
    queryKey: ruleKeys.audience(id),
    queryFn: () => api.get<Audience>(`/audience-profiles/${id}`),
  });
}

function useAudienceMutation<T>(fn: (input: T) => Promise<Audience>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (a) => {
      qc.setQueryData(ruleKeys.audience(a.id), a);
      void qc.invalidateQueries({ queryKey: ruleKeys.audiencesAll, exact: false });
      void invalidateContexts(qc);
    },
  });
}

export const useCreateAudience = () =>
  useAudienceMutation((input: AudienceInput) => api.post<Audience>('/audience-profiles', input));

export const useAddAudienceVersion = (id: string) =>
  useAudienceMutation((input: AudienceInput) =>
    api.post<Audience>(`/audience-profiles/${id}/versions`, input),
  );

export const useArchiveAudience = (id: string) =>
  useAudienceMutation((archive: boolean) =>
    archive
      ? api.delete<Audience>(`/audience-profiles/${id}`)
      : api.post<Audience>(`/audience-profiles/${id}/restore`),
  );

export function useResolvedContext(projectId: string) {
  return useQuery({
    queryKey: [...ruleKeys.project(projectId), 'resolved'],
    queryFn: () => api.get<ResolvedContext>(`/projects/${projectId}/resolved-context`),
  });
}

export function useProjectOverride(projectId: string) {
  return useQuery({
    queryKey: [...ruleKeys.project(projectId), 'override'],
    queryFn: () =>
      api.get<{ current: ProjectOverride | null; history: ProjectOverride[] }>(
        `/projects/${projectId}/rule-override`,
      ),
  });
}

export function useSaveProjectOverride(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { override: RulesLayer; note: string }) =>
      api.put<{ current: ProjectOverride | null; history: ProjectOverride[] }>(
        `/projects/${projectId}/rule-override`,
        input,
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ruleKeys.project(projectId) }),
  });
}
