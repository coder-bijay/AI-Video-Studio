'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ApiError } from '@uvs/api-client';
import { type ContentItem, useClassifyItem } from './api';

/**
 * For items that are not classified yet. The type (factual, fiction, ...) decides whether research
 * and verification are needed, and only the understanding step sets it, never a person.
 */
export function ClassifyNotice({ item }: { item: ContentItem }) {
  const classify = useClassifyItem(item.id);
  if (item.contentType) return null;
  if (item.status === 'NEEDS_CLARIFICATION')
    return (
      <div
        role="status"
        className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
      >
        We need a little more detail to understand this idea.{' '}
        <Link href={`/projects/${item.projectId}/chat`} className="font-medium underline">
          Answer in the chat
        </Link>
      </div>
    );
  const busy =
    classify.isPending ||
    (classify.error instanceof ApiError && classify.error.code === 'ANALYSIS_IN_PROGRESS');
  return (
    <div
      role="status"
      className="mb-6 flex flex-wrap items-center gap-3 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      <span className="min-w-0 basis-full text-zinc-700 sm:basis-0 sm:flex-1 dark:text-zinc-300">
        {busy
          ? 'Working out what kind of video this is…'
          : 'Not classified yet. Until it is, it is treated as factual: research and verification come first.'}
      </span>
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => {
          classify.mutate();
        }}
      >
        {busy ? 'Classifying…' : 'Classify now'}
      </Button>
      {classify.error && !busy ? (
        <span className="basis-full text-red-700 dark:text-red-400">{classify.error.message}</span>
      ) : null}
    </div>
  );
}
