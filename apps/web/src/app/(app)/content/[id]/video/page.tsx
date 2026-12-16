'use client';

import { useParams } from 'next/navigation';
import { LoadingState, StudioIntro } from '@/components/ui/states';
import { LoadError } from '@/features/projects/load-error';
import { useContentItem } from '@/features/projects/api';
import { VideoStudio } from '@/features/videos/video-studio';

export default function VideoStudioPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading" />;
  if (item.isError)
    return <LoadError error={item.error} what="content idea" onRetry={() => void item.refetch()} />;
  return (
    <>
      <StudioIntro
        title="Video Studio"
        description="Render the script and its media into a video. Every render is a new, checked revision."
      />
      <VideoStudio itemId={id} />
    </>
  );
}
