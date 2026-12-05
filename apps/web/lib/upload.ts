'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface UploadedAsset {
  id: string;
  type: string;
  mimeType: string;
  size: number;
  tags: string[];
  provider?: string | null;
  confirmed: boolean;
  scanStatus: 'NOT_SCANNED' | 'PENDING' | 'CLEAN' | 'INFECTED' | 'FAILED';
  scanResult?: string | null;
  /** Stock photos: licence label (e.g. "CC0 1.0") and the page it came from. */
  license?: string | null;
  sourceUrl?: string | null;
  /** Stock photos: where they came from (the library work's id). */
  generation?: { stock?: { externalId?: string } } | null;
  createdAt: string;
}

/** What the renderer can place in a scene. */
export const VISUAL_MIME = ['image/png', 'image/jpeg', 'image/webp', 'video/mp4'] as const;
export const MAX_VISUAL_BYTES = 500 * 1024 * 1024;

export async function sha256Hex(file: Blob) {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Why a file cannot be used as a scene visual, or null when it can. */
export function visualFileProblem(f: File): string | null {
  if (!(VISUAL_MIME as readonly string[]).includes(f.type)) return `${f.name}: use a PNG, JPEG or WebP photo, or an MP4 video`;
  if (f.size > MAX_VISUAL_BYTES) return `${f.name}: larger than 500 MB`;
  if (f.size === 0) return `${f.name}: empty file`;
  return null;
}

/** Signed URL → storage PUT → confirm (which may start a malware scan before the file is usable). */
export async function uploadAsset(projectId: string, file: File, opts: { tags?: string[]; license?: string } = {}): Promise<UploadedAsset> {
  const { assetId, uploadUrl } = await api.post<{ assetId: string; uploadUrl: string }>('/assets/upload-url', {
    projectId,
    mimeType: file.type,
    size: file.size,
    license: opts.license || undefined,
    tags: opts.tags ?? [],
  });
  const put = await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': file.type } });
  if (!put.ok) throw new Error('Upload to storage failed');
  return api.post<UploadedAsset>('/assets/confirm', { assetId, checksum: await sha256Hex(file) });
}

/** A short-lived signed URL to show an asset (only for usable, confirmed assets). */
export function useAssetUrl(id: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ['asset-url', id],
    queryFn: () => api.get<{ url: string; type: string; mimeType: string }>(`/assets/${id}/url`),
    enabled: !!id && enabled,
    // Signed for 10 minutes.
    staleTime: 8 * 60_000,
    retry: false,
  });
}
