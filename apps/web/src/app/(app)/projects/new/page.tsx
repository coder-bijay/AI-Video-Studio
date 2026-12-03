'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/ui/states';
import { useSaveProject } from '@/features/projects/api';
import { ProjectForm } from '@/features/projects/project-form';

export default function NewProjectPage() {
  const router = useRouter();
  const save = useSaveProject();
  return (
    <>
      <Link href="/projects" className="text-sm text-zinc-500 hover:underline">
        ← Projects
      </Link>
      <PageHeader
        title="New project"
        description="A project groups related videos: a channel, topic or series."
      />
      <ProjectForm
        submitLabel="Create project"
        onSubmit={async (input) => {
          const p = await save.mutateAsync(input);
          router.push(`/projects/${p.id}`);
        }}
      />
    </>
  );
}
