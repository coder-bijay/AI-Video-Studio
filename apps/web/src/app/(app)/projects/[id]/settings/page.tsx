'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useArchiveProject, useProject, useSaveProject } from '@/features/projects/api';
import { BrandKitSection } from '@/features/projects/brand-kit';
import { ProjectForm } from '@/features/projects/project-form';
import { ProjectChannels } from '@/features/social/project-channels';

export default function ProjectSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const project = useProject(id);
  const save = useSaveProject(id);
  const archive = useArchiveProject(id);
  const connected = useSearchParams().get('connected');

  if (project.isPending) return <LoadingState label="Loading project" />;
  if (project.isError)
    return <ErrorState message="Could not load project." onRetry={() => void project.refetch()} />;
  const p = project.data;
  const archived = p.status === 'ARCHIVED';

  return (
    <>
      <Link href={`/projects/${p.id}`} className="text-sm text-zinc-500 hover:underline">
        ← {p.name}
      </Link>
      <PageHeader title="Project settings" icon="settings" />
      <ProjectForm
        key={p.updatedAt}
        initial={p}
        submitLabel="Save changes"
        onSubmit={async (input) => {
          await save.mutateAsync(input);
          router.push(`/projects/${p.id}`);
        }}
      />
      <BrandKitSection projectId={p.id} brand={p.settings.brand} archived={archived} />
      <ProjectChannels projectId={p.id} archived={archived} notice={connected} />
      <section className="mt-10 max-w-2xl rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="font-semibold">{archived ? 'Restore project' : 'Archive project'}</h2>
        <p className="mt-1 mb-3 text-sm text-zinc-500">
          {archived
            ? 'Restoring makes the project active again so you can add content.'
            : 'Archiving hides the project and stops new content. Nothing is deleted and you can restore it later.'}
        </p>
        <Button
          variant={archived ? 'secondary' : 'danger'}
          disabled={archive.isPending}
          onClick={() => {
            if (!archived && !window.confirm(`Archive "${p.name}"?`)) return;
            archive.mutate(!archived);
          }}
        >
          {archived ? 'Restore project' : 'Archive project'}
        </Button>
      </section>
    </>
  );
}
