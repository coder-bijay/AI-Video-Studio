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

export const socialKeys = {
  platforms: ['social-platforms'] as const,
  accounts: ['social-accounts'] as const,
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
    queryFn: () => api.get<SocialAccount[]>('/social-accounts'),
  });
}

/** Sends the browser to the platform's consent page. */
export function useConnect() {
  return useMutation({
    mutationFn: (platform: SocialPlatform) =>
      api.post<{ authorizeUrl: string }>(`/social-accounts/${platform.toLowerCase()}/connect`),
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
    }) => api.post<SocialAccount>(`/social-accounts/${platform}/callback`, body),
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
