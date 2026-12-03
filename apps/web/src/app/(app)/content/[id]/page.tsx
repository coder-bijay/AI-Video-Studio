'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useContentItem } from '@/features/projects/api';
import { CATEGORY_LABELS, LANGUAGE_LABELS, STATUS_LABELS } from '@/lib/labels';

export default function ContentItemPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading content idea" />;
  if (item.isError)
    return (
      <ErrorState message="Could not load this content idea." onRetry={() => void item.refetch()} />
    );
  const c = item.data;
  return (
    <>
      <Link href={`/projects/${c.projectId}`} className="text-sm text-zinc-500 hover:underline">
        ← Project
      </Link>
      <PageHeader title={c.title} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone="indigo">{CATEGORY_LABELS[c.category]}</Badge>
        <Badge>{STATUS_LABELS[c.status] ?? c.status}</Badge>
        {c.contentType ? (
          <Badge tone="green">{c.contentType}</Badge>
        ) : (
          <Badge tone="amber">Not classified</Badge>
        )}
        {c.languages.map((l) => (
          <Badge key={l}>{LANGUAGE_LABELS[l]}</Badge>
        ))}
      </div>
      {c.prompt ? (
        <section className="mb-6 max-w-3xl">
          <h2 className="mb-1 text-sm font-semibold">Prompt</h2>
          <p className="text-sm whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.prompt}</p>
        </section>
      ) : null}
      <EmptyState
        title="Chat, research and verification come next"
        description="Phase 4 adds the project chat and classification; Phases 5–6 add research and claim verification."
      />
    </>
  );
}
