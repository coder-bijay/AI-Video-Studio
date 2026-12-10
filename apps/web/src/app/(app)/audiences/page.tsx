'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useAudiences, useCreateAudience } from '@/features/rules/api';
import { AudienceForm } from '@/features/rules/audience-form';

const ages = (min: number | null, max: number | null) =>
  min === null && max === null
    ? 'All ages'
    : `Ages ${min === null ? '0' : String(min)}–${max === null ? '+' : String(max)}`;

export default function AudiencesPage() {
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useAudiences(showArchived);
  const create = useCreateAudience();

  return (
    <>
      <PageHeader
        title="Audience profiles"
        icon="users"
        description="Who a project is for. Child audiences automatically get stricter safety rules."
        actions={
          creating ? null : (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              New audience
            </Button>
          )
        }
      />
      {creating ? (
        <section className="mb-8 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="mb-4 text-lg font-semibold">New audience profile</h2>
          <AudienceForm
            submitLabel="Create audience"
            onSubmit={async (input) => {
              const a = await create.mutateAsync(input);
              router.push(`/audiences/${a.id}`);
            }}
            onCancel={() => {
              setCreating(false);
            }}
          />
        </section>
      ) : null}
      <label className="mb-4 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-indigo-600"
          checked={showArchived}
          onChange={(e) => {
            setShowArchived(e.target.checked);
          }}
        />
        Show archived
      </label>
      {list.isPending ? (
        <LoadingState label="Loading audiences" />
      ) : list.isError ? (
        <ErrorState
          message="Could not load audience profiles."
          onRetry={() => void list.refetch()}
        />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon="users"
          title="No audience profiles yet"
          description="Projects without an audience use the workspace defaults."
        />
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {list.data.map((a) => (
            <li key={a.id}>
              <Link
                href={`/audiences/${a.id}`}
                className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <span className="font-medium">{a.name}</span>
                <span className="text-sm text-zinc-500">
                  {ages(a.current?.ageMin ?? null, a.current?.ageMax ?? null)}
                </span>
                {a.current?.rules.safety?.ageAppropriate ? (
                  <Badge tone="amber">Child-safe</Badge>
                ) : null}
                {a.archived ? <Badge>Archived</Badge> : null}
                <span className="ml-auto text-sm text-zinc-500">v{a.latestVersion}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
