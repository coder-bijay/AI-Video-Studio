'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
// Type-only: the analyser runs in the content worker, never in the browser.
import type { ContentIntent } from '@uvs/ai-core';
import type { Language, Paginated } from '@uvs/shared-types';
import { api } from '@/lib/api';
import { type Job, isActive, useLiveJob } from '@/lib/jobs';
import type { ContentItem } from '@/features/projects/api';
import { projectKeys } from '@/features/projects/api';

export type { ContentIntent, Job };
export { isActive };

export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  attachments: { name: string; mimeType: string; size: number }[];
  preferences: { language?: Language; durationSec?: number };
  intent: ContentIntent | null;
  replyToId: string | null;
  job: Job | null;
  /** The content item already created from this reply, if any. */
  contentItemId?: string | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  projectId: string;
  contentItemId: string | null;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SendInput {
  content: string;
  language?: Language;
  durationSec?: number;
  attachments: {
    name: string;
    mimeType: 'text/plain' | 'text/markdown' | 'text/csv';
    text: string;
  }[];
}

export const chatKeys = {
  list: (projectId: string) => ['projects', projectId, 'conversations'] as const,
  detail: (id: string) => ['conversations', id] as const,
};

export function useConversations(projectId: string) {
  return useQuery({
    queryKey: chatKeys.list(projectId),
    queryFn: () =>
      api.get<Paginated<Conversation>>(`/projects/${projectId}/conversations?pageSize=50`),
  });
}

export function useConversation(id: string | null) {
  return useQuery({
    queryKey: chatKeys.detail(id ?? ''),
    queryFn: () =>
      api.get<Conversation & { messages: ChatMessage[] }>(`/conversations/${id ?? ''}`),
    enabled: !!id,
    // Fallback when SSE is unavailable: poll slowly while a reply is pending.
    refetchInterval: (q) => (q.state.data?.messages.some((m) => isActive(m.job)) ? 5000 : false),
  });
}

export function useCreateConversation(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<Conversation>(`/projects/${projectId}/conversations`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: chatKeys.list(projectId) }),
  });
}

export function useSendMessage(conversationId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SendInput) =>
      api.post<{ message: ChatMessage; job: Job }>(
        `/conversations/${conversationId}/messages`,
        input,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chatKeys.detail(conversationId) });
      void qc.invalidateQueries({ queryKey: chatKeys.list(projectId) });
    },
  });
}

export function useRetry(conversationId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) =>
      api.post<Job>(`/conversations/${conversationId}/messages/${messageId}/retry`),
    onSettled: () => void qc.invalidateQueries({ queryKey: chatKeys.detail(conversationId) }),
  });
}

export function useCreateItemFromIntent(conversationId: string, projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) =>
      api.post<ContentItem>(`/conversations/${conversationId}/messages/${messageId}/content-item`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chatKeys.detail(conversationId) });
      void qc.invalidateQueries({ queryKey: projectKeys.items(projectId) });
      void qc.invalidateQueries({ queryKey: projectKeys.detail(projectId) });
    },
  });
}

/** Live job progress; refreshes the conversation when the job ends. */
export function useJobProgress(job: Job | null, conversationId: string): Job | null {
  const qc = useQueryClient();
  return useLiveJob(job, () => {
    void qc.invalidateQueries({ queryKey: chatKeys.detail(conversationId) });
  });
}
