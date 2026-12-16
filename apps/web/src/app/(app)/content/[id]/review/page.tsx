'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { LoadingState, StudioIntro } from '@/components/ui/states';
import { LoadError } from '@/features/projects/load-error';
import { useContentItem } from '@/features/projects/api';
import { ReviewStudio } from '@/features/review/review-studio';

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const videoId = useSearchParams().get('video') ?? undefined;
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading" />;
  if (item.isError)
    return <LoadError error={item.error} what="content idea" onRetry={() => void item.refetch()} />;
  return (
    <>
      <StudioIntro
        title="Review & approval"
        description="Watch each revision, compare it with earlier ones, and approve or request changes. Approval covers one exact file."
      />
      <ReviewStudio itemId={id} initialVideoId={videoId} />
    </>
  );
}
