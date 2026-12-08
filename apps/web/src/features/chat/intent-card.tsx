'use client';

import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  CATEGORY_LABELS,
  CONTENT_TYPE_LABELS,
  humanize,
  LANGUAGE_LABELS,
  RISK_LABELS,
  RISK_TONES,
} from '@/lib/labels';
import type { ContentIntent } from './api';

/** Structured result of the analysis: what the system understood and what it still needs. */
export function IntentCard({
  intent,
  onCreateItem,
  creating,
  createdItemId,
  createError,
  disabled,
}: {
  intent: ContentIntent;
  onCreateItem: () => void;
  creating: boolean;
  createdItemId: string | null;
  createError: string | null;
  disabled: boolean;
}) {
  if (intent.needsClarification) {
    return (
      <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
        <p className="font-medium">Needs clarification</p>
        <ul className="mt-1 list-disc pl-5">
          {intent.clarifyingQuestions.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs">Reply below to answer.</p>
      </div>
    );
  }
  const ages =
    (intent.audience.ageMin !== null || intent.audience.ageMax !== null) &&
    !/\d/.test(intent.audience.description)
      ? ` (${String(intent.audience.ageMin ?? 0)}–${intent.audience.ageMax === null ? '+' : String(intent.audience.ageMax)})`
      : '';
  const rows: [string, React.ReactNode][] = [
    ['Topic', intent.topic],
    ['Audience', `${intent.audience.description || 'General audience'}${ages}`],
    ['Language', LANGUAGE_LABELS[intent.language]],
    ['Length', intent.durationSec ? `${String(intent.durationSec)} seconds` : 'Not specified'],
    ['Deliverables', intent.deliverables.map(humanize).join(', ')],
  ];
  return (
    <section
      aria-label="Detected content request"
      className="mt-3 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950"
    >
      <p className="mb-2 font-medium">{intent.title || intent.topic}</p>
      <div className="mb-3 flex flex-wrap gap-1.5">
        <Badge tone="indigo">{CONTENT_TYPE_LABELS[intent.contentType] ?? intent.contentType}</Badge>
        <Badge>{CATEGORY_LABELS[intent.category]}</Badge>
        <Badge tone={RISK_TONES[intent.riskLevel] ?? 'neutral'}>
          {RISK_LABELS[intent.riskLevel]}
        </Badge>
        {intent.factualClaimsExpected ? <Badge>Facts will be verified</Badge> : null}
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[7rem_1fr]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
        {intent.entities.length ? (
          <>
            <dt className="text-zinc-500">Mentions</dt>
            <dd className="flex flex-wrap gap-1">
              {intent.entities.map((e) => (
                <Badge key={e.name}>{e.name}</Badge>
              ))}
            </dd>
          </>
        ) : null}
        {intent.riskSignals.length ? (
          <>
            <dt className="text-zinc-500">Risk signals</dt>
            <dd>{intent.riskSignals.map(humanize).join(', ')}</dd>
          </>
        ) : null}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {createdItemId ? (
          <Link
            href={`/content/${createdItemId}`}
            className="font-medium text-indigo-700 hover:underline dark:text-indigo-400"
          >
            Open content item →
          </Link>
        ) : (
          <Button variant="secondary" onClick={onCreateItem} disabled={creating || disabled}>
            {creating ? 'Creating…' : 'Create content item'}
          </Button>
        )}
        {createError ? (
          <span role="alert" className="text-red-600 dark:text-red-400">
            {createError}
          </span>
        ) : null}
      </div>
    </section>
  );
}
