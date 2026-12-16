'use client';

import { useParams } from 'next/navigation';
import { LoadingState, StudioIntro } from '@/components/ui/states';
import { MediaStudio } from '@/features/media/media-studio';
import { LoadError } from '@/features/projects/load-error';
import { useContentItem } from '@/features/projects/api';

export default function MediaStudioPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading" />;
  if (item.isError)
    return <LoadError error={item.error} what="content idea" onRetry={() => void item.refetch()} />;
  return (
    <>
      <StudioIntro
        title="Media Studio"
        description="Narration, visuals and subtitles for a script version. Swap any scene's media for something from your library."
      />
      <MediaStudio itemId={id} projectId={item.data.projectId} />
    </>
  );
}
