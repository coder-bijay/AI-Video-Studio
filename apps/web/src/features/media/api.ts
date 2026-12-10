'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Paginated } from '@uvs/shared-types';
import { api } from '@/lib/api';
import { isActive, type Job } from '@/lib/jobs';

export type AssetKind = 'AUDIO' | 'IMAGE' | 'VIDEO' | 'SUBTITLE';
export type MediaRole = 'VOICE' | 'VISUAL' | 'SUBTITLES';

export interface Asset {
  id: string;
  kind: AssetKind;
  origin: 'GENERATED' | 'UPLOADED';
  status: string;
  title: string;
  filename: string | null;
  mimeType: string;
  sizeBytes: number;
  checksum: string | null;
  tags: string[];
  durationSec: number | null;
  width: number | null;
  height: number | null;
  language: string | null;
  projectId: string | null;
  contentItemId: string | null;
  provenance: {
    provider: string | null;
    model: string | null;
    prompt: string | null;
    voiceId: string | null;
    license: string;
    sourceUrl: string | null;
    attribution: string | null;
    generationJobId: string | null;
  };
  /** Short-lived signed URL; refetch rather than store it. */
  previewUrl: string | null;
  /** A video's measured editing rhythm (P24-03); null for other kinds. */
  analysis: AssetAnalysis | null;
  createdAt: string;
}

/** Length, frame and cuts measured from an uploaded video. */
export interface VideoRhythm {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  aspect: string;
  cuts: number[];
  shotLengths: number[];
  avgShotSec: number;
  medianShotSec: number;
  pace: 'FAST' | 'MEDIUM' | 'SLOW';
  analysedSec: number;
}

export interface AssetAnalysis {
  status: 'PENDING' | 'READY' | 'FAILED' | null;
  rhythm: VideoRhythm | null;
  error: string | null;
}

export interface AssetDetail extends Asset {
  downloadUrl: string | null;
  usedBy: { scriptVersionId: string; sceneIndex: number; role: MediaRole }[];
}

export interface Voice {
  id: string;
  name: string;
  languages: string[];
  description: string;
  /** Meant for children's videos; listed first. */
  kids?: boolean;
  previewUrl?: string | null;
}

/** A kids' voice from the provider's library, usable once added. */
export interface LibraryVoice {
  id: string;
  name: string;
  description: string;
  previewUrl: string | null;
  ownerPublicId: string;
  language: string | null;
}

export interface MediaScene {
  index: number;
  kind: string;
  narration: string;
  visualPrompt: string;
  motionPrompt: string;
  durationSec: number;
  sfx: string | null;
  shade: string | null;
  voice: Asset | null;
  visual: Asset | null;
}

export interface MediaPlan {
  scriptVersionId: string;
  language: string;
  traceable: boolean;
  music: string | null;
  /** The script's video type; kids rhymes can be sung. */
  mode: string;
  scenes: MediaScene[];
  subtitles: Asset | null;
  job: Job | null;
}

export interface AssetFilters {
  kind?: AssetKind | undefined;
  tag?: string | undefined;
  q?: string | undefined;
  origin?: 'GENERATED' | 'UPLOADED' | undefined;
  page?: number;
}

/** Accepted by the API (checked again server-side, including the file's real bytes). */
export const UPLOAD_ACCEPT = 'image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,video/mp4';

export const assetKeys = {
  all: ['assets'] as const,
  list: (f: AssetFilters) => ['assets', 'list', f] as const,
  detail: (id: string) => ['assets', 'detail', id] as const,
  plan: (versionId: string) => ['script-versions', versionId, 'media'] as const,
};

const qs = (f: AssetFilters) => {
  const p = new URLSearchParams({ pageSize: '24', page: String(f.page ?? 1) });
  for (const k of ['kind', 'tag', 'q', 'origin'] as const) {
    const v = f[k];
    if (v) p.set(k, v);
  }
  return p.toString();
};

export function useAssets(f: AssetFilters) {
  return useQuery({
    queryKey: assetKeys.list(f),
    queryFn: () => api.get<Paginated<Asset>>(`/assets?${qs(f)}`),
    placeholderData: keepPreviousData,
    // Signed preview URLs live 10 minutes; refresh well before they expire.
    staleTime: 4 * 60 * 1000,
    refetchInterval: 8 * 60 * 1000,
  });
}

export function useAsset(id: string | null) {
  return useQuery({
    queryKey: assetKeys.detail(id ?? ''),
    queryFn: () => api.get<AssetDetail>(`/assets/${id ?? ''}`),
    enabled: !!id,
    staleTime: 4 * 60 * 1000,
  });
}

/** Follows a video while the worker measures it. */
export function useAnalysedAsset(id: string | null) {
  return useQuery({
    queryKey: assetKeys.detail(id ?? ''),
    queryFn: () => api.get<AssetDetail>(`/assets/${id ?? ''}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.analysis?.status === 'PENDING' ? 2000 : false),
  });
}

/** Measure a video again (after a failure, or an upload made before analysis existed). */
export function useAnalyseAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<Asset>(`/assets/${id}/analyse`),
    onSuccess: (a) => qc.invalidateQueries({ queryKey: assetKeys.detail(a.id) }),
  });
}

export interface UploadInput {
  file: File;
  title: string;
  tags: string[];
  license: string;
  attribution?: string;
  sourceUrl?: string;
  projectId?: string;
  contentItemId?: string;
}

/** Signed upload: ask the API for a URL, PUT the file straight to storage, then confirm. */
export function useUpload() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (u: UploadInput) => {
      const { asset, upload } = await api.post<{
        asset: Asset;
        upload: { url: string; method: 'PUT'; headers: Record<string, string> };
      }>('/assets/upload-url', {
        filename: u.file.name,
        mimeType: u.file.type,
        sizeBytes: u.file.size,
        title: u.title || undefined,
        tags: u.tags,
        license: u.license,
        attribution: u.attribution || undefined,
        sourceUrl: u.sourceUrl || undefined,
        projectId: u.projectId,
        contentItemId: u.contentItemId,
      });
      const res = await fetch(upload.url, {
        method: upload.method,
        headers: upload.headers,
        body: u.file,
      });
      if (!res.ok) throw new Error('The file could not be sent to storage. Try again.');
      return api.post<Asset>('/assets/confirm', { assetId: asset.id });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: assetKeys.all });
    },
  });
}

export function useUpdateAsset(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { title?: string; tags?: string[]; license?: string }) =>
      api.patch<Asset>(`/assets/${id}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: assetKeys.all });
    },
  });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<undefined>(`/assets/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: assetKeys.all });
    },
  });
}

export function useVoices() {
  return useQuery({
    queryKey: ['voices'],
    queryFn: () =>
      api.get<{ provider: string; voices: Voice[]; stale?: boolean; kidsLibrary?: boolean }>(
        '/voices',
      ),
    staleTime: 10 * 60 * 1000,
  });
}

export function useKidsVoices(language: string, enabled: boolean) {
  return useQuery({
    queryKey: ['voices', 'kids', language],
    queryFn: () =>
      api.get<{ available: boolean; language: string; voices: LibraryVoice[] }>(
        `/voices/kids?language=${encodeURIComponent(language)}`,
      ),
    enabled,
    staleTime: 10 * 60 * 1000,
  });
}

export function useAddKidsVoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { language: string; voiceId: string; ownerPublicId: string }) =>
      api.post<{ voiceId: string; name: string }>('/voices/kids/add', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['voices'] });
    },
  });
}

export function useMediaPlan(versionId: string | null) {
  return useQuery({
    queryKey: assetKeys.plan(versionId ?? ''),
    queryFn: () => api.get<MediaPlan>(`/script-versions/${versionId ?? ''}/media`),
    enabled: !!versionId,
    refetchInterval: (q) => (isActive(q.state.data?.job) ? 5000 : 8 * 60 * 1000),
  });
}

export interface GenerateMediaInput {
  voiceId: string;
  speed: number;
  pronunciations: { term: string; say: string }[];
  include: { voice: boolean; images: boolean; subtitles: boolean };
  regenerate: boolean;
}

export function useGenerateMedia(versionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GenerateMediaInput) =>
      api.post<{ job: Job }>(`/script-versions/${versionId}/media/generate`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: assetKeys.plan(versionId) });
    },
  });
}

export function useSelectMedia(versionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { scene: number; role: MediaRole; assetId: string }) =>
      api.put<MediaPlan>(`/script-versions/${versionId}/media/${String(v.scene)}/${v.role}`, {
        assetId: v.assetId,
      }),
    onSuccess: (plan) => {
      qc.setQueryData(assetKeys.plan(versionId), plan);
      void qc.invalidateQueries({ queryKey: ['assets', 'detail'] });
    },
  });
}
