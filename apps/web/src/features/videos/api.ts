'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Watermark } from '@uvs/validation';
import { api } from '@/lib/api';
import { isActive, type Job } from '@/lib/jobs';

export type RenderMode = 'TEMPLATE' | 'AI_ANIMATION' | 'HYBRID';
export type SceneMode = 'TEMPLATE' | 'AI_ANIMATION';

export interface RenderOptions {
  aiAnimation: boolean;
  aiAnimationProvider: string | null;
  outputs: Record<string, { width: number; height: number }>;
  fps: number[];
  defaults: {
    output: string;
    fps: number;
    burnSubtitles: boolean;
    showTitle: boolean;
    music?: boolean;
    musicVolume?: number;
    soundEffects?: boolean;
  };
}

export interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

export interface VideoView {
  id: string;
  contentItemId: string;
  scriptVersionId: string;
  revision: number;
  language: string;
  mode: RenderMode;
  status: 'QUEUED' | 'RENDERING' | 'READY' | 'FAILED';
  settings: {
    preset: string;
    width: number;
    height: number;
    fps: number;
    burnSubtitles: boolean;
    showTitle: boolean;
    music?: boolean;
    musicVolume?: number;
    soundEffects?: boolean;
    song?: boolean;
    extraOutputs?: { preset: string; width: number; height: number }[];
  };
  checksum: string | null;
  durationSec: number | null;
  sizeBytes: number | null;
  /** `notes`: what the render changed on its own, e.g. a scene the video model could not animate. */
  validation: { passed: boolean; checks: Check[]; notes?: string[] } | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  videoUrl: string | null;
  posterUrl: string | null;
  /** Designed thumbnail (P24-06), the default YouTube thumbnail. */
  thumbnailUrl?: string | null;
  subtitlesUrl: string | null;
  formats?: VideoFormatView[];
  job: Job | null;
  review: { state: ReviewState; approval: ApprovalView | null };
}

/** Another format of the same revision, approved together with the main file. */
export interface VideoFormatView {
  preset: string;
  width: number;
  height: number;
  checksum: string;
  durationSec: number;
  sizeBytes: number;
  videoUrl: string;
  posterUrl: string | null;
  downloadUrl: string;
}

export type ReviewState = 'NOT_READY' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

export interface ApprovalView {
  id: string;
  videoId: string;
  revision: number;
  checksum: string;
  decision: 'APPROVED' | 'REJECTED';
  comment: string;
  reviewerId: string;
  createdAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  supersededByRevision: number | null;
  formatChecksums?: Record<string, string> | null;
}

export interface VideoDetail extends VideoView {
  downloadUrl: string | null;
  /** The designed thumbnail, named after the video. */
  thumbnailDownloadUrl?: string | null;
  scenes: {
    index: number;
    kind: string;
    mode: SceneMode;
    transition: string;
    onScreenText: string;
    narration: string;
    plannedSec: number;
    startSec: number | null;
    durationSec: number | null;
    visualAssetId: string;
    voiceAssetId: string | null;
    clipAssetId: string | null;
    thumbnailUrl: string | null;
  }[];
}

export interface RenderInput {
  mode: RenderMode;
  sceneModes?: SceneMode[];
  output: string;
  extraOutputs: string[];
  fps: number;
  burnSubtitles: boolean;
  showTitle: boolean;
  music: boolean;
  musicVolume: number;
  soundEffects: boolean;
  /** Burned-in captions light up word by word. */
  highlightWords?: boolean;
  /** Kids rhymes: sing it with karaoke lyrics. */
  song?: boolean;
  /** Left out: the project's default; null: none. */
  watermark?: Watermark | null;
}

export const videoKeys = {
  list: (itemId: string) => ['content-items', itemId, 'videos'] as const,
  detail: (id: string) => ['videos', id] as const,
};

/** Stops a render that is waiting or running; the revision then ends as failed ("Cancelled"). */
export function useCancelRender(itemId: string, videoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.post<Job>(`/jobs/${jobId}/cancel`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: videoKeys.list(itemId) });
      void qc.invalidateQueries({ queryKey: videoKeys.detail(videoId) });
    },
  });
}

export function useRenderOptions() {
  return useQuery({
    queryKey: ['video-render-options'],
    queryFn: () => api.get<RenderOptions>('/video-render-options'),
    staleTime: Infinity,
  });
}

export function useVideos(itemId: string) {
  return useQuery({
    queryKey: videoKeys.list(itemId),
    queryFn: () => api.get<VideoView[]>(`/content-items/${itemId}/videos`),
    refetchInterval: (q) => (q.state.data?.some((v) => isActive(v.job)) ? 4000 : 8 * 60 * 1000),
  });
}

export function useVideo(id: string | null) {
  return useQuery({
    queryKey: videoKeys.detail(id ?? ''),
    queryFn: () => api.get<VideoDetail>(`/videos/${id ?? ''}`),
    enabled: !!id,
    refetchInterval: (q) => (isActive(q.state.data?.job) ? 4000 : 8 * 60 * 1000),
  });
}

export function useRender(itemId: string, versionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RenderInput) =>
      api.post<{ video: VideoView; job: Job }>(`/script-versions/${versionId}/videos`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: videoKeys.list(itemId) });
    },
  });
}

/** A vertical Short cut from whole scenes of a finished video; its state is its job's. */
export interface ShortView {
  id: string;
  videoId: string;
  title: string;
  /** Counted from 1. */
  fromScene: number;
  toScene: number;
  startSec: number;
  endSec: number;
  checksum: string | null;
  sizeBytes: number | null;
  createdAt: string;
  videoUrl: string | null;
  downloadUrl: string | null;
  job: Job | null;
}
const shortsKey = (videoId: string) => ['videos', videoId, 'shorts'] as const;

export function useShorts(videoId: string) {
  return useQuery({
    queryKey: shortsKey(videoId),
    queryFn: () => api.get<ShortView[]>(`/videos/${videoId}/shorts`),
    refetchInterval: (q) => (q.state.data?.some((s) => isActive(s.job)) ? 3000 : 8 * 60 * 1000),
  });
}

export function useShortActions(videoId: string) {
  const qc = useQueryClient();
  const onSettled = () => {
    void qc.invalidateQueries({ queryKey: shortsKey(videoId) });
  };
  return {
    create: useMutation({
      mutationFn: (body: { fromScene: number; toScene: number; title: string }) =>
        api.post<ShortView>(`/videos/${videoId}/shorts`, body),
      onSettled,
    }),
    stop: useMutation({
      mutationFn: (jobId: string) => api.post<Job>(`/jobs/${jobId}/cancel`),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete<undefined>(`/videos/${videoId}/shorts/${id}`),
      onSettled,
    }),
  };
}
