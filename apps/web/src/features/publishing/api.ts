'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { SocialPlatform } from '@/features/social/api';

export type PublishStatus =
  'SCHEDULED' | 'QUEUED' | 'UPLOADING' | 'PROCESSING' | 'PUBLISHED' | 'FAILED' | 'CANCELLED';

export interface DestinationInput {
  socialAccountId: string;
  title: string;
  caption: string;
  hashtags: string[];
  privacy: string | null;
  coverTimeSec: number | null;
  thumbnailAssetId: string | null;
  madeForKids: boolean;
  /** Which approved format to send; null sends the main file. */
  format: string | null;
}

export interface PublishBody {
  revision: number;
  checksum: string;
  confirm: true;
  idempotencyKey: string;
  destinations: DestinationInput[];
  schedule?: { localTime: string; timezone: string };
}

export interface PublishDefaults {
  title: string;
  description: string;
  caption: string;
  hashtags: string[];
  durationSec: number | null;
  width: number | null;
  height: number | null;
}

export interface PublishLogView {
  at: string;
  level: string;
  event: string;
  message: string;
}

export interface PublishJobView {
  id: string;
  requestId: string;
  contentItemId: string;
  videoId: string;
  revision: number;
  checksum: string;
  platform: SocialPlatform;
  socialAccountId: string;
  account: { displayName: string; handle: string | null; status: string };
  metadata: Omit<DestinationInput, 'socialAccountId'>;
  scheduledAt: string | null;
  timezone: string | null;
  scheduledLocal: string | null;
  status: PublishStatus;
  remotePostId: string | null;
  remoteUrl: string | null;
  /** Post-publish analytics; null until read. A count is null when the platform gives none. */
  stats: {
    views: number | null;
    likes: number | null;
    comments: number | null;
    at: string;
  } | null;
  attempts: number;
  error: string | null;
  errorKind: string | null;
  publishedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  canRetry: boolean;
  canCancel: boolean;
  logs?: PublishLogView[];
}

export interface Issue {
  field: string;
  message: string;
}

export interface MetadataProblem {
  socialAccountId: string;
  platform: SocialPlatform;
  account: string;
  errors: Issue[];
}

export interface PublishPreview {
  ok: true;
  warnings: { socialAccountId: string; platform: SocialPlatform; warnings: Issue[] }[];
  scheduledAt: string | null;
  scheduledLocal: string | null;
}

export interface PublishFilters {
  status?: PublishStatus | '';
  platform?: SocialPlatform | '';
  contentItemId?: string;
  videoId?: string;
  page?: number;
  pageSize?: number;
  /** Calendar range (ISO times): posts published, scheduled or made in [from, to). */
  from?: string;
  to?: string;
}

export const publishKeys = {
  all: ['publish-jobs'] as const,
  list: (f: PublishFilters) => ['publish-jobs', 'list', f] as const,
  job: (id: string) => ['publish-jobs', 'job', id] as const,
  defaults: (videoId: string) => ['publish-defaults', videoId] as const,
};

const active = (s: PublishStatus) => s === 'QUEUED' || s === 'UPLOADING' || s === 'PROCESSING';

export function usePublishDefaults(videoId: string) {
  return useQuery({
    queryKey: publishKeys.defaults(videoId),
    queryFn: () => api.get<PublishDefaults>(`/videos/${videoId}/publish-defaults`),
  });
}

export function usePublishJobs(f: PublishFilters) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, String(v));
  return useQuery({
    queryKey: publishKeys.list(f),
    queryFn: () =>
      api.get<{ items: PublishJobView[]; total: number; page: number; pageSize: number }>(
        `/publish-jobs?${q.toString()}`,
      ),
    // Keep watching while anything is on its way.
    refetchInterval: (query) =>
      query.state.data?.items.some((j) => active(j.status)) ? 4000 : false,
  });
}

export function usePublishJob(id: string | null) {
  return useQuery({
    queryKey: publishKeys.job(id ?? ''),
    queryFn: () => api.get<PublishJobView>(`/publish-jobs/${id ?? ''}`),
    enabled: !!id,
    refetchInterval: (query) =>
      query.state.data && active(query.state.data.status) ? 4000 : false,
  });
}

export function usePreviewPublish(videoId: string) {
  return useMutation({
    mutationFn: (body: PublishBody) =>
      api.post<PublishPreview>(`/videos/${videoId}/publish/preview`, body),
  });
}

export function usePublish(videoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PublishBody) =>
      api.post<{
        requestId: string;
        scheduledAt: string | null;
        replayed?: boolean;
        jobs: PublishJobView[];
      }>(`/videos/${videoId}/${body.schedule ? 'schedule' : 'publish'}`, body),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: publishKeys.all });
    },
  });
}

export interface StatsSummary {
  published: number;
  measured: number;
  views: number;
  likes: number;
  comments: number;
  lastReadAt: string | null;
}

export function usePublishStats() {
  return useQuery({
    queryKey: ['publish-stats'],
    queryFn: () => api.get<StatsSummary>('/publish-jobs/stats'),
  });
}

/** Reads views, likes and comments back from the platforms (the server skips fresh ones). */
export function useRefreshStats() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ updated: number; failed: number }>('/publish-jobs/stats/refresh'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: publishKeys.all });
      void qc.invalidateQueries({ queryKey: ['publish-stats'] });
    },
  });
}

export function useRetryPublish() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<PublishJobView>(`/publish-jobs/${id}/retry`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: publishKeys.all });
    },
  });
}

export function useCancelPublish() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<PublishJobView>(`/publish-jobs/${id}/cancel`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: publishKeys.all });
    },
  });
}

export const STATUS_LABEL: Record<PublishStatus, string> = {
  SCHEDULED: 'Scheduled',
  QUEUED: 'Queued',
  UPLOADING: 'Uploading',
  PROCESSING: 'Processing',
  PUBLISHED: 'Published',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export const STATUS_TONE: Record<PublishStatus, 'neutral' | 'indigo' | 'amber' | 'green' | 'red'> =
  {
    SCHEDULED: 'indigo',
    QUEUED: 'neutral',
    UPLOADING: 'amber',
    PROCESSING: 'amber',
    PUBLISHED: 'green',
    FAILED: 'red',
    CANCELLED: 'neutral',
  };
