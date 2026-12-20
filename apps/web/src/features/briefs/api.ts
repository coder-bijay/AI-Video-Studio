'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { VideoMode } from '@uvs/shared-types';
import type { VideoBrief } from '@uvs/validation';
import { api } from '@/lib/api';
import { type ContentItem, projectKeys } from '@/features/projects/api';

export type AutopilotStage =
  'OFF' | 'SCHEDULED' | 'SCRIPT' | 'MEDIA' | 'RENDER' | 'WORKING' | 'WAITING' | 'FAILED' | 'REVIEW';

export interface AutopilotStatus {
  enabled: boolean;
  stage: AutopilotStage;
  message: string;
}

const autopilotKey = (id: string) => ['content-items', id, 'autopilot'] as const;

export function useSaveBrief(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { mode: VideoMode; brief: VideoBrief }) =>
      api.patch<ContentItem>(`/content-items/${itemId}`, input),
    onSuccess: (item) => {
      qc.setQueryData(projectKeys.item(itemId), item);
      void qc.invalidateQueries({ queryKey: autopilotKey(itemId) });
    },
  });
}

/** Switch source fact-checking on or off for one video. */
export function useSetFactCheck(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (factCheck: boolean) =>
      api.patch<ContentItem>(`/content-items/${itemId}`, { factCheck }),
    onSuccess: (item) => {
      qc.setQueryData(projectKeys.item(itemId), item);
      void qc.invalidateQueries({ queryKey: ['content-items', itemId] });
    },
  });
}

export function useAutopilot(itemId: string) {
  return useQuery({
    queryKey: autopilotKey(itemId),
    queryFn: () => api.get<AutopilotStatus>(`/content-items/${itemId}/autopilot`),
    // Follow a running item; the server sweep takes the next step on its own.
    refetchInterval: (q) =>
      q.state.data?.enabled && q.state.data.stage !== 'REVIEW' ? 5000 : false,
  });
}

export function useAdvanceAutopilot(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<AutopilotStatus>(`/content-items/${itemId}/autopilot/advance`, {}),
    onSuccess: (s) => {
      qc.setQueryData(autopilotKey(itemId), s);
      void qc.invalidateQueries({ queryKey: ['content-items', itemId] });
    },
  });
}
