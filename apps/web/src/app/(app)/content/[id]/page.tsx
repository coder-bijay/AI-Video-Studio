'use client';

import { useParams } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { LoadingState } from '@/components/ui/states';
import { useSetFactCheck } from '@/features/briefs/api';
import { BriefPanel } from '@/features/briefs/brief-panel';
import { FactCheckSwitch } from '@/features/briefs/fact-check-switch';
import { PipelineStepper } from '@/features/progress/pipeline-stepper';
import { LoadError } from '@/features/projects/load-error';
import { useContentItem } from '@/features/projects/api';
import { ClassifyNotice } from '@/features/projects/classify-notice';
import { ResearchStudio } from '@/features/research/research-studio';
import { VerificationStudio } from '@/features/verification/verification-studio';
import { CATEGORY_LABELS, CONTENT_TYPE_LABELS, LANGUAGE_LABELS } from '@/lib/labels';

export default function ContentItemPage() {
  const { id } = useParams<{ id: string }>();
  const item = useContentItem(id);
  if (item.isPending) return <LoadingState label="Loading content idea" />;
  if (item.isError)
    return <LoadError error={item.error} what="content idea" onRetry={() => void item.refetch()} />;
  const c = item.data;
  return (
    <>
      <div className="mb-5 flex flex-wrap gap-2">
        <Badge tone="indigo">{CATEGORY_LABELS[c.category]}</Badge>
        {c.contentType ? (
          <Badge tone="green">{CONTENT_TYPE_LABELS[c.contentType] ?? c.contentType}</Badge>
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
        <section className="mb-6 max-w-3xl rounded-2xl border-l-4 border-indigo-400 bg-white px-5 py-4 shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:bg-zinc-900">
          <h2 className="mb-1 text-xs font-semibold text-zinc-500">Prompt</h2>
          <p className="text-[15px] whitespace-pre-wrap text-zinc-800 dark:text-zinc-200">
            {c.prompt}
          </p>
        </section>
      ) : null}
      <BriefPanel item={c} />
      <FactCheckSection itemId={c.id} on={c.factCheck} fiction={c.contentType === 'FICTIONAL'} />
      <div className="space-y-10">
        {c.contentType === 'FICTIONAL' || !c.factCheck ? (
          // Fiction needs no sources; research stays available but out of the way.
          <details className="group rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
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
