'use client';

import { ApiError } from '@uvs/api-client';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import type { Project } from '@/features/projects/api';
import {
  type ChatMessage,
  isActive,
  useConversation,
  useCreateItemFromIntent,
  useJobProgress,
  useRetry,
  useSendMessage,
} from './api';
import { Composer } from './composer';
import { IntentCard } from './intent-card';

function JobStatus({
  message,
  conversationId,
  onRetry,
  retrying,
}: {
  message: ChatMessage;
  conversationId: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const job = useJobProgress(message.job, conversationId);
  if (!job) return null;
  if (isActive(job)) {
    return (
      <div role="status" className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
        <span className="h-1.5 w-32 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <span
            className="block h-full bg-indigo-500 transition-all"
            style={{ width: `${String(Math.max(job.progress, 5))}%` }}
          />
        </span>
        {job.status === 'QUEUED' ? 'Waiting to analyse…' : 'Analysing your request…'}
      </div>
    );
  }
  if (job.status === 'FAILED' || job.status === 'CANCELLED') {
    return (
      <div
        role="alert"
        className="mt-2 flex flex-wrap items-center gap-2 text-xs text-red-700 dark:text-red-400"
      >
        {job.status === 'FAILED' ? (job.error ?? 'Analysis failed.') : 'Analysis was cancelled.'}
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={onRetry} disabled={retrying}>
          Try again
        </Button>
      </div>
    );
  }
  return null;
}

export function Thread({ conversationId, project }: { conversationId: string; project: Project }) {
  const conv = useConversation(conversationId);
  const send = useSendMessage(conversationId, project.id);
  const retry = useRetry(conversationId);
  const createItem = useCreateItemFromIntent(conversationId, project.id);
  const [created, setCreated] = useState<Record<string, string>>({});
  const [createError, setCreateError] = useState<{ id: string; message: string } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const count = conv.data?.messages.length ?? 0;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  if (conv.isPending) return <LoadingState label="Loading conversation" />;
  if (conv.isError)
    return (
      <ErrorState message="Could not load this conversation." onRetry={() => void conv.refetch()} />
    );

  const messages = conv.data.messages;
  const pending = messages.some((m) => isActive(m.job));
  const archived = project.status === 'ARCHIVED';

  return (
    <div className="flex min-h-[32rem] flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:border-zinc-800 dark:bg-zinc-900">
      <ol
        aria-label="Messages"
        aria-live="polite"
        className="flex flex-1 flex-col gap-4 overflow-y-auto p-4"
      >
        {messages.length === 0 ? (
          <li className="m-auto max-w-sm text-center text-sm text-zinc-500">
            Describe the video you want. I’ll work out the topic, type, audience and risk, and ask
            if anything important is unclear.
          </li>
        ) : null}
        {messages.map((m) =>
          m.role === 'USER' ? (
            <li key={m.id} className="ml-auto max-w-[85%]">
              <div className="rounded-lg bg-indigo-600 px-3 py-2 text-sm whitespace-pre-wrap text-white">
                {m.content}
              </div>
              {m.attachments.length || m.preferences.language || m.preferences.durationSec ? (
                <p className="mt-1 text-right text-xs text-zinc-500">
                  {[
                    ...m.attachments.map((a) => `📎 ${a.name}`),
                    m.preferences.language ? `Language: ${m.preferences.language}` : null,
                    m.preferences.durationSec ? `${String(m.preferences.durationSec)}s` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
              <JobStatus
                message={m}
                conversationId={conversationId}
                retrying={retry.isPending}
                onRetry={() => {
                  retry.mutate(m.id);
                }}
              />
            </li>
          ) : (
            <li key={m.id} className="mr-auto w-full max-w-[85%]">
              <div className="rounded-lg bg-zinc-100 px-3 py-2 text-sm whitespace-pre-wrap dark:bg-zinc-800">
                {m.content}
              </div>
              {m.intent ? (
                <IntentCard
                  intent={m.intent}
                  disabled={archived}
                  creating={createItem.isPending && createItem.variables === m.id}
                  createdItemId={created[m.id] ?? m.contentItemId ?? null}
                  createError={createError?.id === m.id ? createError.message : null}
                  onCreateItem={() => {
                    setCreateError(null);
                    createItem.mutate(m.id, {
                      onSuccess: (item) => {
                        setCreated((c) => ({ ...c, [m.id]: item.id }));
                      },
                      onError: (err) => {
                        setCreateError({
                          id: m.id,
                          message:
                            err instanceof ApiError ? err.message : 'Could not create the item.',
                        });
                      },
                    });
                  }}
                />
              ) : null}
            </li>
          ),
        )}
        <div ref={bottom} />
      </ol>
      <Composer
        languages={project.languages}
        disabled={pending || archived}
        disabledReason={
          archived ? 'This project is archived.' : pending ? 'Waiting for the reply…' : undefined
        }
        onSend={(input) => send.mutateAsync(input)}
      />
    </div>
  );
}
