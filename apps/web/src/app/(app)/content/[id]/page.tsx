'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { buttonClass } from '@/components/ui/button';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useSetFactCheck } from '@/features/briefs/api';
import { BriefPanel } from '@/features/briefs/brief-panel';
import { FactCheckSwitch } from '@/features/briefs/fact-check-switch';
import { PipelineStepper } from '@/features/progress/pipeline-stepper';
import { useContentItem } from '@/features/projects/api';
import { ClassifyNotice } from '@/features/projects/classify-notice';
import { ResearchStudio } from '@/features/research/research-studio';
import { VerificationStudio } from '@/features/verification/verification-studio';
import { CATEGORY_LABELS, LANGUAGE_LABELS, STATUS_LABELS } from '@/lib/labels';

export default function ContentItemPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading content idea" />;
  if (item.isError)
    return (
      <ErrorState message="Could not load this content idea." onRetry={() => void item.refetch()} />
    );
  const c = item.data;
  return (
    <>
      <Link href={`/projects/${c.projectId}`} className="text-sm text-zinc-500 hover:underline">
        ← Project
      </Link>
      <PageHeader
        title={c.title}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={`/content/${c.id}/script`} className={buttonClass('secondary')}>
              Script Studio
            </Link>
            <Link href={`/content/${c.id}/media`} className={buttonClass('secondary')}>
              Media Studio
            </Link>
            <Link href={`/content/${c.id}/video`} className={buttonClass('secondary')}>
              Video Studio
            </Link>
            <Link href={`/content/${c.id}/review`} className={buttonClass('secondary')}>
              Review
            </Link>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone="indigo">{CATEGORY_LABELS[c.category]}</Badge>
        <Badge>{STATUS_LABELS[c.status] ?? c.status}</Badge>
        {c.contentType ? (
          <Badge tone="green">{c.contentType}</Badge>
        ) : (
          <Badge tone="amber">Not classified</Badge>
        )}
        {c.languages.map((l) => (
          <Badge key={l}>{LANGUAGE_LABELS[l]}</Badge>
        ))}
      </div>
      <ClassifyNotice item={c} />
      <PipelineStepper itemId={c.id} stamp={`${c.contentType ?? ''}:${c.status}`} />
      {c.prompt ? (
        <section className="mb-6 max-w-3xl">
          <h2 className="mb-1 text-sm font-semibold">Prompt</h2>
          <p className="text-sm whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.prompt}</p>
        </section>
      ) : null}
      <BriefPanel item={c} />
      <FactCheckSection itemId={c.id} on={c.factCheck} fiction={c.contentType === 'FICTIONAL'} />
      <div className="space-y-10">
        {c.contentType === 'FICTIONAL' || !c.factCheck ? (
          // Fiction needs no sources; research stays available but out of the way.
          <details className="group rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <summary className="cursor-pointer text-sm font-medium">
              {c.contentType === 'FICTIONAL'
                ? 'Research (optional for fiction)'
                : 'Research (optional)'}
              <span className="ml-2 font-normal text-zinc-500">
                Not needed to write the script. Open it if you want sources anyway.
              </span>
            </summary>
            <div className="mt-4">
              <ResearchStudio itemId={c.id} />
            </div>
          </details>
        ) : (
          <ResearchStudio itemId={c.id} />
        )}
        {c.factCheck ? <VerificationStudio itemId={c.id} /> : null}
      </div>
    </>
  );
}

function FactCheckSection({
  itemId,
  on,
  fiction,
}: {
  itemId: string;
  on: boolean;
  fiction: boolean;
}) {
  const set = useSetFactCheck(itemId);
  if (fiction) return null;
  return (
    <section className="mb-6 max-w-3xl space-y-1">
      <FactCheckSwitch
        checked={on}
        disabled={set.isPending}
        onChange={(v) => {
          set.mutate(v);
        }}
      />
      {set.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {set.error.message}
        </p>
      ) : null}
    </section>
  );
}
