'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/states';
import type { ContentItem } from '@/features/projects/api';
import { type AutopilotStage, useAdvanceAutopilot, useAutopilot, useSaveBrief } from './api';
import { type BriefDraft, BriefEditor, briefErrors } from './brief-editor';
import { MODE_INFO, MUSIC_LABELS } from './modes';

const STAGE: Record<
  AutopilotStage,
  { label: string; tone: 'neutral' | 'indigo' | 'amber' | 'green' | 'red' }
> = {
  OFF: { label: 'Off', tone: 'neutral' },
  SCHEDULED: { label: 'Planned', tone: 'neutral' },
  SCRIPT: { label: 'Next: script', tone: 'indigo' },
  MEDIA: { label: 'Next: media', tone: 'indigo' },
  RENDER: { label: 'Next: render', tone: 'indigo' },
  WORKING: { label: 'Working', tone: 'indigo' },
  WAITING: { label: 'Waiting for you', tone: 'amber' },
  FAILED: { label: 'Stopped', tone: 'red' },
  REVIEW: { label: 'Ready to review', tone: 'green' },
};

function AutopilotCard({ item }: { item: ContentItem }) {
  const status = useAutopilot(item.id);
  const advance = useAdvanceAutopilot(item.id);
  if (!item.brief.autopilot || !status.data) return null;
  const s = status.data;
  const stage = STAGE[s.stage];
  const canStep =
    s.stage === 'SCHEDULED' || s.stage === 'SCRIPT' || s.stage === 'MEDIA' || s.stage === 'RENDER';
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-md border border-indigo-200 bg-indigo-50/50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/40"
      role="status"
      aria-live="polite"
    >
      <span className="font-medium">Autopilot</span>
      <Badge tone={stage.tone}>{stage.label}</Badge>
      {s.stage === 'WORKING' ? <Spinner /> : null}
      <span className="min-w-0 basis-full text-zinc-700 sm:basis-0 sm:flex-1 dark:text-zinc-300">
        {s.message}
        {s.stage === 'SCHEDULED' && item.brief.startAt
          ? ` (${new Date(item.brief.startAt).toLocaleString()})`
          : null}
      </span>
      {canStep ? (
        <Button
          variant="secondary"
          disabled={advance.isPending}
          onClick={() => {
            advance.mutate();
          }}
        >
          Continue now
        </Button>
      ) : null}
      {s.stage === 'REVIEW' ? (
        <span className="w-full text-xs text-zinc-500 sm:order-last">
          Edited the script afterwards? Autopilot waits; press Continue now to make a new revision.
        </span>
      ) : null}
      {s.stage === 'REVIEW' ? (
        <Link
          href={`/content/${item.id}/review`}
          className="font-medium text-indigo-700 hover:underline dark:text-indigo-300"
        >
          Review →
        </Link>
      ) : null}
    </div>
  );
}

function Summary({ item }: { item: ContentItem }) {
  const b = item.brief;
  const facts: [string, string][] = [];
  if (b.durationSec) facts.push(['Length', `${String(b.durationSec)} s`]);
  if (b.hook) facts.push(['Hook', b.hook]);
  if (b.cta) facts.push(['Call to action', b.cta]);
  if (b.steps.length) facts.push(['Steps', `${String(b.steps.length)} given`]);
  if (b.script) facts.push(['Script', `${String(b.script.split(/\s+/).length)} words`]);
  if (b.assetIds.length) facts.push(['Your media', `${String(b.assetIds.length)} items`]);
  if (b.product) {
    facts.push(['Product', [b.product.brand, b.product.name].filter(Boolean).join(' ')]);
    if (b.product.highlights.length) facts.push(['Highlights', b.product.highlights.join(' · ')]);
    if (b.product.price) facts.push(['Price', b.product.price]);
  }
  if (b.character) facts.push(['Mascot', b.character.name]);
  if (b.reference.url || b.reference.notes)
    facts.push(['Style reference', b.reference.url ?? 'notes']);
  facts.push(['Music', MUSIC_LABELS[b.music]]);
  facts.push(['Sound effects', b.soundEffects ? 'On' : 'Off']);
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-sm">
      {facts.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-zinc-500">{k}</dt>
          <dd className="truncate">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The item's video type and brief, editable, with the autopilot status. */
export function BriefPanel({ item }: { item: ContentItem }) {
  const save = useSaveBrief(item.id);
  const [draft, setDraft] = useState<BriefDraft | null>(null);
  const errors = save.error instanceof ApiError ? briefErrors(save.error.details) : {};
  const info = MODE_INFO[item.mode];

  return (
    <section
      aria-labelledby="brief-h"
      className="mb-8 max-w-4xl space-y-3 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="brief-h" className="text-sm font-semibold">
          Video type: {info.label}
        </h2>
        {draft ? null : (
          <Button
            variant="secondary"
            onClick={() => {
              save.reset();
              setDraft({ mode: item.mode, brief: item.brief });
            }}
          >
            Edit brief
          </Button>
        )}
      </div>
      <AutopilotCard item={item} />
      {draft ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft, {
              onSuccess: () => {
                setDraft(null);
              },
            });
          }}
        >
          <BriefEditor
            draft={draft}
            onChange={(d) => {
              setDraft(d);
              if (save.error) save.reset();
            }}
            errors={errors}
            projectId={item.projectId}
          />
          {save.error && !Object.keys(errors).length ? (
            <p className="text-sm text-red-600 dark:text-red-400">{save.error.message}</p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save brief'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft(null);
              }}
            >
              Cancel
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Changes apply to the next script you generate; existing versions stay as they are.
          </p>
        </form>
      ) : (
        <>
          <p className="text-sm text-zinc-500">{info.hint}</p>
          <Summary item={item} />
        </>
      )}
    </section>
  );
}
