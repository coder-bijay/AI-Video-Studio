'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useAddAudienceVersion, useArchiveAudience, useAudience } from '@/features/rules/api';
import { AudienceForm } from '@/features/rules/audience-form';
import { RulesSummary } from '@/features/rules/rules-summary';
import { formatDate } from '@/lib/labels';

export default function AudiencePage() {
  const { id } = useParams<{ id: string }>();
  const audience = useAudience(id);
  const addVersion = useAddAudienceVersion(id);
  const archive = useArchiveAudience(id);
  const [editing, setEditing] = useState(false);

  if (audience.isPending) return <LoadingState label="Loading audience" />;
  if (audience.isError) {
    const missing = audience.error instanceof ApiError && audience.error.status === 404;
    return (
      <ErrorState
        {...(missing
          ? { title: 'Audience profile not found' }
          : { message: 'Could not load the audience.' })}
      />
    );
  }
  const a = audience.data;

  return (
    <>
      <Link href="/audiences" className="text-sm text-zinc-500 hover:underline">
        ← Audience profiles
      </Link>
      <PageHeader
        title={a.name}
        icon="users"
        actions={
          <>
            <Button
              variant={a.archived ? 'secondary' : 'danger'}
              disabled={archive.isPending}
              onClick={() => {
                if (
                  !a.archived &&
                  !window.confirm(`Archive "${a.name}"? Projects using it keep working.`)
                )
                  return;
                archive.mutate(!a.archived);
              }}
            >
              {a.archived ? 'Restore' : 'Archive'}
            </Button>
            {editing || a.archived ? null : (
              <Button
                onClick={() => {
                  setEditing(true);
                }}
              >
                Edit
              </Button>
            )}
          </>
        }
      />
      {a.archived ? (
        <p className="mb-6 text-sm text-zinc-500">
          <Badge>Archived</Badge> Archived profiles can’t be assigned to new projects.
        </p>
      ) : null}
      {editing ? (
        <section className="mb-8 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="mb-1 text-lg font-semibold">Edit (creates v{a.latestVersion + 1})</h2>
          <p className="mb-4 text-sm text-zinc-500">
            Earlier versions and snapshots that used them stay unchanged.
          </p>
          <AudienceForm
            key={a.latestVersion}
            initial={a}
            submitLabel="Save new version"
            onSubmit={async (input) => {
              await addVersion.mutateAsync(input);
              setEditing(false);
            }}
            onCancel={() => {
              setEditing(false);
            }}
          />
        </section>
      ) : null}
      <h2 className="mb-3 text-lg font-semibold">Versions</h2>
      <ol className="flex flex-col gap-3">
        {a.versions.map((v, i) => (
          <li
            key={v.id}
            className="rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="font-medium">Version {v.version}</span>
              {i === 0 ? <Badge tone="green">Current</Badge> : null}
              <span className="text-sm text-zinc-500">{formatDate(v.createdAt)}</span>
            </div>
            <dl className="mb-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]">
              <dt className="text-zinc-500">Ages</dt>
              <dd>
                {v.ageMin ?? 'any'} – {v.ageMax ?? 'any'}
              </dd>
              {(
                [
                  ['Reading level', v.readingLevel],
                  ['Tone', v.tone],
                  ['Visual guidance', v.visualGuidance],
                  ['Safety notes', v.safetyNotes],
                ] as const
              )
                .filter(([, val]) => val)
                .map(([k, val]) => (
                  <div key={k} className="contents">
                    <dt className="text-zinc-500">{k}</dt>
                    <dd className="break-words">{val}</dd>
                  </div>
                ))}
            </dl>
            <RulesSummary rules={v.rules} />
          </li>
        ))}
      </ol>
    </>
  );
}
