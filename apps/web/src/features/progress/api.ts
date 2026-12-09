'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type StepKey = 'research' | 'verify' | 'script' | 'media' | 'video' | 'review' | 'publish';
export type StepState = 'done' | 'working' | 'blocked' | 'todo' | 'skipped';

export interface ProgressStep {
  key: StepKey;
  label: string;
  state: StepState;
  detail: string;
}

export interface Progress {
  steps: ProgressStep[];
  current: StepKey | null;
}

/** `stamp` changes when the item itself changes (type, status), which refreshes the steps. */
export function useProgress(itemId: string, stamp = '') {
  return useQuery({
    queryKey: ['content-items', itemId, 'progress', stamp] as const,
    queryFn: () => api.get<Progress>(`/content-items/${itemId}/progress`),
    // Follow background work; stop polling when nothing is running.
    refetchInterval: (q) => (q.state.data?.steps.some((s) => s.state === 'working') ? 4000 : false),
  });
}
