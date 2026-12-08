'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { type ApprovalView, type ReviewState, videoKeys } from '@/features/videos/api';

export interface VideoApproval {
  videoId: string;
  revision: number;
  checksum: string | null;
  state: ReviewState;
  supersededBy: number | null;
  approval: ApprovalView | null;
  history: ApprovalView[];
}

export interface Publishability {
  publishable: boolean;
  approval: ApprovalView | null;
  code: string | null;
  message: string | null;
}

export const reviewKeys = {
  video: (id: string) => ['videos', id, 'approval'] as const,
  publishability: (id: string, revision: number) =>
    ['videos', id, 'publishability', revision] as const,
  history: (itemId: string) => ['content-items', itemId, 'approvals'] as const,
};

export function useVideoApproval(id: string | null) {
  return useQuery({
    queryKey: reviewKeys.video(id ?? ''),
    queryFn: () => api.get<VideoApproval>(`/videos/${id ?? ''}/approval`),
    enabled: !!id,
  });
}

export function usePublishability(id: string | null, revision: number | null) {
  return useQuery({
    queryKey: reviewKeys.publishability(id ?? '', revision ?? 0),
    queryFn: () =>
      api.get<Publishability>(
        `/videos/${id ?? ''}/revisions/${String(revision ?? 0)}/publishability`,
      ),
    enabled: !!id && !!revision,
  });
}

export function useApprovalHistory(itemId: string) {
  return useQuery({
    queryKey: reviewKeys.history(itemId),
    queryFn: () => api.get<ApprovalView[]>(`/content-items/${itemId}/approvals`),
  });
}

/** Approve or reject one exact revision, naming the checksum of the file that was reviewed. */
export function useDecide(itemId: string, videoId: string, revision: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { decision: 'approve' | 'reject'; checksum: string; comment: string }) =>
      api.post<ApprovalView>(`/videos/${videoId}/revisions/${String(revision)}/${body.decision}`, {
        checksum: body.checksum,
        comment: body.comment,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['videos', videoId] });
      void qc.invalidateQueries({ queryKey: videoKeys.list(itemId) });
      void qc.invalidateQueries({ queryKey: reviewKeys.history(itemId) });
      void qc.invalidateQueries({ queryKey: ['content-items', itemId] });
    },
  });
}
