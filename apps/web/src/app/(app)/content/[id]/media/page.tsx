'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { MediaStudio } from '@/features/media/media-studio';
import { useContentItem } from '@/features/projects/api';

export default function MediaStudioPage() {
  const { id } = useParams<{ id: string }>();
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
        title="Media Studio"
        description="Narration, visuals and subtitles for a script version. Swap any scene's media for something from your library."
      />
      <MediaStudio itemId={id} projectId={item.data.projectId} />
    </>
  );
}
