'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContentCategory, Language, Paginated, VideoMode } from '@uvs/shared-types';
import type { BrandKit, VideoBrief, Watermark } from '@uvs/validation';
import { api } from '@/lib/api';

export interface Project {
  id: string;
  name: string;
  description: string;
  category: ContentCategory;
  audienceProfileId: string | null;
  defaultLanguage: Language;
  languages: Language[];
  visualStyle: string;
  status: 'ACTIVE' | 'ARCHIVED';
  settings: {
    targetDurationSec?: number;
    tone?: string;
    customInstructions?: string;
    /** Used by renders that do not choose their own watermark (autopilot too). */
    watermark?: Watermark | null;
    /** Accent colour, caption style and end card for every render (autopilot too). */
    brand?: BrandKit | null;
  };
  contentItemCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContentItem {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  topic: string | null;
  contentType: string | null;
  category: ContentCategory;
  riskLevel: string | null;
  languages: Language[];
  status: string;
  mode: VideoMode;
  brief: VideoBrief;
  /** Facts are checked against sources before the script (off by default). */
  factCheck: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectListQuery {
  page: number;
  pageSize: number;
  status: 'ACTIVE' | 'ARCHIVED';
  category?: ContentCategory | undefined;
  q?: string | undefined;
}

export type ProjectInput = Pick<
  Project,
  | 'name'
  | 'description'
  | 'category'
  | 'audienceProfileId'
  | 'defaultLanguage'
  | 'languages'
  | 'visualStyle'
  | 'settings'
>;

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(o)
      .filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const projectKeys = {
  all: ['projects'] as const,
  list: (q: ProjectListQuery) => ['projects', 'list', q] as const,
  detail: (id: string) => ['projects', id] as const,
  items: (id: string) => ['projects', id, 'content-items'] as const,
  item: (id: string) => ['content-items', id] as const,
};

export function useProjects(q: ProjectListQuery) {
  return useQuery({
    queryKey: projectKeys.list(q),
    queryFn: () => api.get<Paginated<Project>>(`/projects?${qs({ ...q })}`),
    placeholderData: keepPreviousData,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: projectKeys.detail(id),
    queryFn: () => api.get<Project>(`/projects/${id}`),
    enabled: !!id,
  });
}

export function useSaveProject(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProjectInput) =>
      id ? api.patch<Project>(`/projects/${id}`, input) : api.post<Project>('/projects', input),
    onSuccess: (p) => {
      qc.setQueryData(projectKeys.detail(p.id), p);
      void qc.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}

/** Saves only the project's default watermark; its other settings stay as they are. */
export function useSaveProjectWatermark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      projectId,
      watermark,
    }: {
      projectId: string;
      watermark: Watermark | null;
    }) => {
      const p = await api.get<Project>(`/projects/${projectId}`);
      return api.patch<Project>(`/projects/${projectId}`, {
        settings: { ...p.settings, watermark },
      });
    },
    onSuccess: (p) => {
      qc.setQueryData(projectKeys.detail(p.id), p);
    },
  });
}

/** Saves only the project's brand kit (`null` removes it); other settings stay as they are. */
export function useSaveProjectBrand(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (brand: BrandKit | null) => {
      const p = await api.get<Project>(`/projects/${projectId}`);
      return api.patch<Project>(`/projects/${projectId}`, { settings: { ...p.settings, brand } });
    },
    onSuccess: (p) => {
      qc.setQueryData(projectKeys.detail(p.id), p);
    },
  });
}

export function useArchiveProject(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (archive: boolean) =>
      archive
        ? api.delete<Project>(`/projects/${id}`)
        : api.post<Project>(`/projects/${id}/restore`),
    onSuccess: (p) => {
      qc.setQueryData(projectKeys.detail(p.id), p);
      void qc.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}

export function useContentItems(projectId: string) {
  return useQuery({
    queryKey: projectKeys.items(projectId),
    queryFn: () =>
      api.get<Paginated<ContentItem>>(`/projects/${projectId}/content-items?pageSize=100`),
  });
}

export function useCreateContentItem(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      title: string;
      prompt: string;
      mode?: VideoMode;
      brief?: VideoBrief;
      factCheck?: boolean;
    }) =>
      api.post<ContentItem>(`/projects/${projectId}/content-items`, input).then(async (item) => {
        // Classify it right away through the understanding job. If that cannot start now, the item
        // page offers the same action, so creation still succeeds.
        await api.post(`/content-items/${item.id}/classify`, {}).catch(() => undefined);
        return item;
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectKeys.items(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    },
  });
}

export function useContentItem(id: string) {
  return useQuery({
    queryKey: projectKeys.item(id),
    queryFn: () => api.get<ContentItem>(`/content-items/${id}`),
    // While the item is being classified, follow it until the type arrives.
    refetchInterval: (q) =>
      q.state.data &&
      !q.state.data.contentType &&
      q.state.data.status === 'DRAFT' &&
      q.state.dataUpdateCount < 40
        ? 3000
        : false,
  });
}

export function useClassifyItem(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(`/content-items/${itemId}/classify`, {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['content-items', itemId] }),
  });
}
