'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type SocialPlatform = 'YOUTUBE' | 'INSTAGRAM' | 'TIKTOK';
export type AccountStatus =
  'CONNECTED' | 'NEEDS_PERMISSIONS' | 'EXPIRED' | 'REVOKED' | 'ERROR' | 'DISCONNECTED';

export interface PlatformInfo {
  platform: SocialPlatform;
  label: string;
  api: string;
  requiredScopes: string[];
  scopeLabels: Record<string, string>;
  capabilities: {
    nativeScheduling: boolean;
    minDurationSec: number;
    maxDurationSec: number;
    maxSizeBytes: number;
    titleMax: number | null;
    captionMax: number;
    hashtagsMax: number;
    privacy: string[];
    customThumbnail: boolean;
    coverFrame: boolean;
  };
  requirements: string[];
  docsUrl: string;
  configured: boolean;
  mode: 'live' | 'mock' | null;
  /** The callback to register in the platform's developer console. */
  redirectUri: string;
  /** Where the app keys come from: the server's environment, the app's settings, or nowhere yet. */
  keySource?: 'env' | 'saved' | 'none';
}

/** A platform's app keys as an admin sees them (the secret is never sent back). */
export interface AppCredential {
  platform: SocialPlatform;
  label: string;
  source: 'env' | 'saved' | 'none';
  clientId: string | null;
  hasSecret: boolean;
  updatedAt: string | null;
  redirectUri: string;
  envNames: string[];
}

export interface SocialAccount {
  id: string;
  platform: SocialPlatform;
  displayName: string;
  handle: string | null;
  accountType: string | null;
  avatarUrl: string | null;
  status: AccountStatus;
  scopes: { scope: string; label: string }[];
  missingScopes: { scope: string; label: string }[];
  tokenExpiresAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  connectedAt: string;
}

/** An account with the projects it posts for. */
export interface SocialAccountWithProjects extends SocialAccount {
  projects: { id: string; name: string; archived: boolean; isDefault: boolean }[];
}

/** An account as one project sees it. */
export interface ProjectAccount extends SocialAccount {
  isDefault: boolean;
}

export const socialKeys = {
  platforms: ['social-platforms'] as const,
  appCredentials: ['social-app-credentials'] as const,
  accounts: ['social-accounts'] as const,
  project: (projectId: string) => ['social-accounts', 'project', projectId] as const,
};

export function usePlatforms() {
  return useQuery({
    queryKey: socialKeys.platforms,
    queryFn: () => api.get<PlatformInfo[]>('/social-platforms'),
    staleTime: 10 * 60_000,
  });
}

export function useSocialAccounts() {
  return useQuery({
    queryKey: socialKeys.accounts,
    queryFn: () => api.get<SocialAccountWithProjects[]>('/social-accounts'),
  });
}

/** The channels one project posts to. */
export function useProjectAccounts(projectId: string | undefined) {
  return useQuery({
    queryKey: socialKeys.project(projectId ?? ''),
    queryFn: () => api.get<ProjectAccount[]>(`/projects/${projectId ?? ''}/social-accounts`),
    enabled: !!projectId,
  });
}

export function useLinkAccount(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, isDefault }: { accountId: string; isDefault: boolean }) =>
      api.put<ProjectAccount>(`/projects/${projectId}/social-accounts/${accountId}`, {
        isDefault,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.accounts });
    },
  });
}

export function useUnlinkAccount(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) =>
      api.delete<undefined>(`/projects/${projectId}/social-accounts/${accountId}`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.accounts });
    },
  });
}

/**
 * Sends the browser to the platform's consent page. Started from a project, the new account is
 * linked to that project when it comes back.
 */
export function useConnect() {
  return useMutation({
    mutationFn: ({ platform, projectId }: { platform: SocialPlatform; projectId?: string }) =>
      api.post<{ authorizeUrl: string }>(
        `/social-accounts/${platform.toLowerCase()}/connect`,
        projectId ? { projectId } : {},
      ),
    onSuccess: ({ authorizeUrl }) => {
      window.location.assign(authorizeUrl);
    },
  });
}

export function useFinishConnect(platform: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      code?: string;
      state: string;
      error?: string;
      errorDescription?: string;
    }) =>
      api.post<SocialAccount & { linkedProjectId: string | null }>(
        `/social-accounts/${platform}/callback`,
        body,
      ),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.accounts });
    },
  });
}

export function useCheckAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<
        SocialAccount & {
          limits: {
            privacy: string[] | null;
            maxDurationSec: number | null;
            canPost: boolean;
            reason: string | null;
          } | null;
        }
      >(`/social-accounts/${id}/check`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.accounts });
    },
  });
}

export function useDisconnect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<undefined>(`/social-accounts/${id}`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.accounts });
    },
  });
}

/** Admins only: each platform's app keys. */
export function useAppCredentials(enabled: boolean) {
  return useQuery({
    queryKey: socialKeys.appCredentials,
    queryFn: () => api.get<AppCredential[]>('/social-app-credentials'),
    enabled,
  });
}

export function useSaveAppCredential() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { platform: SocialPlatform; clientId: string; clientSecret: string }) =>
      api.put<AppCredential>(`/social-app-credentials/${v.platform.toLowerCase()}`, {
        clientId: v.clientId,
        clientSecret: v.clientSecret,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.appCredentials });
      void qc.invalidateQueries({ queryKey: socialKeys.platforms });
    },
  });
}

export function useDeleteAppCredential() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (platform: SocialPlatform) =>
      api.delete<undefined>(`/social-app-credentials/${platform.toLowerCase()}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.appCredentials });
      void qc.invalidateQueries({ queryKey: socialKeys.platforms });
    },
  });
}
