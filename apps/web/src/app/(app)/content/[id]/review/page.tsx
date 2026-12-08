'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useContentItem } from '@/features/projects/api';
import { ReviewStudio } from '@/features/review/review-studio';

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const videoId = useSearchParams().get('video') ?? undefined;
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading" />;
  if (item.isError)
    return (
      <ErrorState message="Could not load this content idea." onRetry={() => void item.refetch()} />
    );
  return (
    <>
      <Link href={`/content/${id}`} className="text-sm text-zinc-500 hover:underline">
        ← {item.data.title}
      </Link>
      <PageHeader
        title="Review & approval"
        description="Watch each revision, compare it with earlier ones, and approve or request changes. Approval covers one exact file."
      />
      <ReviewStudio itemId={id} initialVideoId={videoId} />
    </>
  );
}
