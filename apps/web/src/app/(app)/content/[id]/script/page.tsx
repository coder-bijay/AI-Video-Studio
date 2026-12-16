'use client';

import { useParams } from 'next/navigation';
import { LoadingState, StudioIntro } from '@/components/ui/states';
import { LoadError } from '@/features/projects/load-error';
import { useContentItem, useProject } from '@/features/projects/api';
import { ScriptStudio } from '@/features/scripts/script-studio';

export default function ScriptPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  const project = useProject(item.data?.projectId ?? '');
  if (item.isPending || (item.data && project.isPending)) return <LoadingState label="Loading" />;
  if (item.isError || project.isError || !project.data)
    return <LoadError error={item.error} what="content idea" onRetry={() => void item.refetch()} />;
  return (
    <>
      <StudioIntro
        title="Script Studio"
        description="Scene-by-scene scripts in each language. Every edit is saved as a new version."
      />
      <ScriptStudio itemId={id} languages={project.data.languages} />
    </>
  );
}
