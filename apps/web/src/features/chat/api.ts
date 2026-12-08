'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
// Type-only: the analyser runs in the content worker, never in the browser.
import type { ContentIntent } from '@uvs/ai-core';
import type { JobStatus, Language, Paginated } from '@uvs/shared-types';
import { useEffect, useState } from 'react';
import { API_BASE_URL, api } from '@/lib/api';
import type { ContentItem } from '@/features/projects/api';
import { projectKeys } from '@/features/projects/api';

export type { ContentIntent };

export interface Job {
  id: string;
  type: string;
  status: JobStatus;
  progress: number;
  error: string | null;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  attachments: { name: string; mimeType: string; size: number }[];
  preferences: { language?: Language; durationSec?: number };
  intent: ContentIntent | null;
  replyToId: string | null;
  job: Job | null;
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

const ACTIVE: JobStatus[] = ['QUEUED', 'RUNNING'];
export const isActive = (j: Job | null | undefined) => !!j && ACTIVE.includes(j.status);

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

/**
 * Live job progress over server-sent events. Refreshes the conversation when the job ends.
 * EventSource reconnects on its own; the slower query polling above covers the rest.
 */
export function useJobProgress(job: Job | null, conversationId: string): Job | null {
  const qc = useQueryClient();
  const [live, setLive] = useState<Job | null>(null);
  const jobId = job && isActive(job) ? job.id : null;

  useEffect(() => {
    if (!jobId || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${API_BASE_URL}/jobs/${jobId}/events`, { withCredentials: true });
    es.addEventListener('job', (e) => {
      const next = JSON.parse((e as MessageEvent<string>).data) as Job;
      setLive(next);
      if (!ACTIVE.includes(next.status)) {
        es.close();
        void qc.invalidateQueries({ queryKey: chatKeys.detail(conversationId) });
      }
    });
    return () => {
      es.close();
    };
  }, [jobId, conversationId, qc]);

  return live?.id === job?.id ? live : job;
}
