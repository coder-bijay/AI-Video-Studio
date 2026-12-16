'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useConversations, useCreateConversation } from '@/features/chat/api';
import { Thread } from '@/features/chat/thread';
import { useProject } from '@/features/projects/api';
import { LoadError } from '@/features/projects/load-error';
import { formatDate } from '@/lib/labels';

function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const search = useSearchParams();
  const project = useProject(id);
  const list = useConversations(id);
  const create = useCreateConversation(id);
  const selected = search.get('c') ?? list.data?.items[0]?.id ?? null;

  if (project.isPending) return <LoadingState label="Loading project" />;
  if (project.isError)
    return (
      <LoadError error={project.error} what="project" onRetry={() => void project.refetch()} />
    );
  const p = project.data;
  const archived = p.status === 'ARCHIVED';
  const open = (cid: string) => {
    router.replace(`/projects/${id}/chat?c=${cid}`);
  };
  const newConversation = () => {
    create.mutate(undefined, {
      onSuccess: (c) => {
        open(c.id);
      },
    });
  };

  return (
    <>
      <Link href={`/projects/${id}`} className="text-sm text-zinc-500 hover:underline">
        ← {p.name}
      </Link>
      <PageHeader
        title="Chat"
        icon="sparkles"
        description="Describe what you want to make. Each reply shows how the request was understood."
        actions={
          archived ? null : (
            <Button variant="secondary" onClick={newConversation} disabled={create.isPending}>
              New conversation
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-4 lg:flex-row">
        <nav aria-label="Conversations" className="lg:w-64 lg:shrink-0">
          {list.isPending ? (
            <LoadingState label="Loading conversations" />
          ) : list.isError ? (
            <ErrorState
              message="Could not load conversations."
              onRetry={() => void list.refetch()}
            />
          ) : list.data.items.length === 0 ? (
            <p className="text-sm text-zinc-500">No conversations yet.</p>
          ) : (
            <ul className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
              {list.data.items.map((c) => (
                <li key={c.id} className="shrink-0">
                  <button
                    type="button"
                    aria-current={c.id === selected ? 'true' : undefined}
                    onClick={() => {
                      open(c.id);
                    }}
                    className="w-56 rounded-md px-3 py-2 text-left text-sm hover:bg-zinc-100 aria-current:bg-zinc-200 lg:w-full dark:hover:bg-zinc-800 dark:aria-current:bg-zinc-800"
                  >
                    <span className="block truncate font-medium">{c.title}</span>
                    <span className="text-xs text-zinc-500">
                      {formatDate(c.updatedAt)} · {c.messageCount} message
                      {c.messageCount === 1 ? '' : 's'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
        {selected ? (
          <Thread key={selected} conversationId={selected} project={p} />
        ) : (
          <div className="flex min-h-[20rem] flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-zinc-300 p-6 text-center dark:border-zinc-700">
            <p className="text-sm text-zinc-500">
              Start a conversation to plan a new video for this project.
            </p>
            {archived ? null : (
              <Button onClick={newConversation} disabled={create.isPending}>
                Start a conversation
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ChatPage />
    </Suspense>
  );
}
