'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useContentItem } from '@/features/projects/api';
import { VideoStudio } from '@/features/videos/video-studio';

export default function VideoStudioPage() {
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
        title="Video Studio"
        description="Render the script and its media into a video. Every render is a new, checked revision."
      />
      <VideoStudio itemId={id} />
    </>
  );
}
