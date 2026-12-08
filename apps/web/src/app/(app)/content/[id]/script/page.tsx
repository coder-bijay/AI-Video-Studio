'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useContentItem, useProject } from '@/features/projects/api';
import { ScriptStudio } from '@/features/scripts/script-studio';

export default function ScriptPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  const project = useProject(item.data?.projectId ?? '');
  if (item.isPending || (item.data && project.isPending)) return <LoadingState label="Loading" />;
  if (item.isError || project.isError || !project.data)
    return (
      <ErrorState message="Could not load this content idea." onRetry={() => void item.refetch()} />
    );
  return (
    <>
      <Link href={`/content/${id}`} className="text-sm text-zinc-500 hover:underline">
        ← {item.data.title}
      </Link>
      <PageHeader
        title="Script Studio"
        description="Scene-by-scene scripts in each language. Every edit is saved as a new version."
      />
      <ScriptStudio itemId={id} languages={project.data.languages} />
    </>
  );
}
