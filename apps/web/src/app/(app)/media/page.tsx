import { PageHeader } from '@/components/ui/states';
import { MediaLibrary } from '@/features/media/library';

export default function MediaPage() {
  return (
    <>
      <PageHeader
        title="Media Library"
        icon="image"
        description="Generated narration, visuals and subtitles, and the files you upload. Everything is private to you."
      />
      <MediaLibrary />
    </>
  );
}
