'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { SocialPlatform } from '@/features/social/api';
import type { PublishStatus } from '@/features/publishing/api';

export interface DashboardPost {
  id: string;
  platform: SocialPlatform;
  account: string;
  status: PublishStatus;
  scheduledAt: string | null;
  publishedAt: string | null;
  remoteUrl: string | null;
  error: string | null;
  contentItemId: string;
  revision: number;
}

export interface Dashboard {
  counts: {
    projects: number;
    contentItems: number;
    inProgress: number;
    pendingVerification: number;
    claimsToReview: number;
    awaitingApproval: number;
    scheduledPosts: number;
    published30d: number;
    failed7d: number;
    accountsNeedingAttention: number;
    estimatedCost30dUsd: number;
  };
  itemsByStatus: Record<string, number>;
  recentItems: {
    id: string;
    title: string;
    status: string;
    updatedAt: string;
    project: { id: string; name: string };
  }[];
  awaitingApproval: {
    videoId: string;
    revision: number;
    contentItemId: string;
    title: string;
    readyAt: string | null;
  }[];
  upcomingPosts: DashboardPost[];
  recentPosts: DashboardPost[];
  runningJobs: {
    id: string;
    type: string;
    label: string;
    status: string;
    progress: number;
    createdAt: string;
    title?: string | null;
    link?: string;
  }[];
}

export interface NotificationItem {
  id: string;
  kind: 'JOB_FAILED' | 'REVIEW_READY' | 'PUBLISHED' | 'PUBLISH_FAILED' | 'ACCOUNT_ATTENTION';
  title: string;
  body: string | null;
  link: string;
  at: string;
  unread: boolean;
}

export interface Usage {
  days: number;
  estimated: boolean;
  totalCostUsd: number;
  byKind: { kind: string; unit: string; quantity: number; events: number; costUsd: number }[];
  byProvider: {
    provider: string;
    model: string | null;
    kind: string;
    quantity: number;
    events: number;
    costUsd: number;
  }[];
  byProject: { projectId: string | null; name: string; events: number; costUsd: number }[];
  byDay: { date: string; events: number; costUsd: number }[];
  recent: {
    id: string;
    kind: string;
    provider: string;
    model: string | null;
    quantity: number;
    unit: string;
    costUsd: number | null;
    contentItemId: string | null;
    generationJobId: string | null;
    publishJobId: string | null;
    at: string;
  }[];
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  deadLetters: number;
}

export interface Metrics {
  days: number;
  queues: { queue: string; counts: QueueCounts | null }[];
  jobs: {
    type: string;
    label: string;
    total: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    active: number;
    avgSec: number | null;
    p95Sec: number | null;
  }[];
  providerFailures: { provider: string; failed: number }[];
  renders: {
    total: number;
    ready: number;
    failed: number;
    active: number;
    avgRenderSec: number | null;
    p95RenderSec: number | null;
    avgVideoSec: number | null;
    totalBytes: number;
  };
  publishing: { platform: SocialPlatform; status: PublishStatus; count: number }[];
}

export interface DeadLetter {
  queue: string;
  id: string;
  name: string;
  label: string;
  failedReason: string;
  generationJobId: string | null;
  entityId: string;
  correlationId: string;
  at: string;
}

export const opsKeys = {
  dashboard: ['dashboard'] as const,
  notifications: ['notifications'] as const,
  usage: (days: number) => ['usage', days] as const,
  metrics: (days: number) => ['ops-metrics', days] as const,
  deadLetters: ['dead-letters'] as const,
};

export function useDashboard() {
  return useQuery({
    queryKey: opsKeys.dashboard,
    queryFn: () => api.get<Dashboard>('/dashboard'),
    refetchInterval: (q) => (q.state.data?.runningJobs.length ? 5000 : 60_000),
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: opsKeys.notifications,
    queryFn: () => api.get<{ items: NotificationItem[]; unread: number }>('/notifications'),
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ unread: number }>('/notifications/read'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: opsKeys.notifications });
    },
  });
}

export function useUsage(days: number) {
  return useQuery({
    queryKey: opsKeys.usage(days),
    queryFn: () => api.get<Usage>(`/usage?days=${String(days)}`),
  });
}

export function useMetrics(days: number) {
  return useQuery({
    queryKey: opsKeys.metrics(days),
    queryFn: () => api.get<Metrics>(`/ops/metrics?days=${String(days)}`),
    refetchInterval: 15_000,
  });
}

export function useDeadLetters() {
  return useQuery({
    queryKey: opsKeys.deadLetters,
    queryFn: () => api.get<DeadLetter[]>('/ops/dead-letters'),
  });
}

export function useRetryDeadLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: { queue: string; id: string }) =>
      api.post<{ jobId: string }>(`/ops/dead-letters/${d.queue}/${d.id}/retry`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: opsKeys.deadLetters });
      void qc.invalidateQueries({ queryKey: ['ops-metrics'] });
    },
  });
}

export function useDiscardDeadLetter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (d: { queue: string; id: string }) =>
      api.delete<undefined>(`/ops/dead-letters/${d.queue}/${d.id}`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: opsKeys.deadLetters });
    },
  });
}

export const usd = (n: number) =>
  n === 0 ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
export const secs = (n: number | null) =>
  n === null ? '—' : n >= 60 ? `${(n / 60).toFixed(1)} min` : `${String(n)} s`;
