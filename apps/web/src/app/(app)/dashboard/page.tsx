'use client';

import Link from 'next/link';
import { EmptyState, PageHeader } from '@/components/ui/states';
import { useSession } from '@/features/auth/session';

const cards = [
  { title: 'Projects', body: 'Channels, topics and series you produce videos for.' },
  { title: 'Pending verification', body: 'Claims waiting for evidence or human review.' },
  { title: 'Awaiting approval', body: 'Rendered revisions that need your sign-off.' },
  { title: 'Publishing', body: 'Scheduled and recent posts across platforms.' },
];

export default function DashboardPage() {
  const { data: user } = useSession();
  return (
    <>
      <PageHeader
        title={user ? `Welcome, ${user.displayName}` : 'Dashboard'}
        description="Overview of your projects, verification queue, approvals and publishing."
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <section
            key={c.title}
            className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <h2 className="text-sm font-semibold">{c.title}</h2>
            <p className="mt-1 text-2xl font-semibold">0</p>
            <p className="mt-1 text-xs text-zinc-500">{c.body}</p>
          </section>
        ))}
      </div>
      <div className="mt-8">
        <EmptyState
          title="No projects yet"
          description="Create a project for a channel or topic, such as Cat Facts or Science for Kids."
          action={
            <Link href="/projects" className="text-sm font-medium text-indigo-600 hover:underline">
              Go to projects
            </Link>
          }
        />
      </div>
    </>
  );
}
