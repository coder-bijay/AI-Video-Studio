'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Icon } from '@/components/ui/icons';
import { TextareaField } from '@/components/ui/select';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { ApiError } from '@uvs/api-client';
import { EMPTY_BRIEF, videoBriefSchema } from '@uvs/validation';
import { type BriefDraft, BriefEditor, briefErrors } from '@/features/briefs/brief-editor';
import { MODE_INFO } from '@/features/briefs/modes';
import { TEMPLATE_ART, VIDEO_TEMPLATES } from '@/features/briefs/templates';
import { FactCheckSwitch } from '@/features/briefs/fact-check-switch';
import { useContentItems, useCreateContentItem, useProject } from '@/features/projects/api';
import { CATEGORY_LABELS, formatDate, LANGUAGE_LABELS, STATUS_LABELS } from '@/lib/labels';

function NewContentItem({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const create = useCreateContentItem(projectId);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<BriefDraft>({ mode: 'IDEA', brief: EMPTY_BRIEF });
  const [factCheck, setFactCheck] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const fieldErrors = create.error instanceof ApiError ? briefErrors(create.error.details) : {};
  return (
    <form
      className="mb-8 flex flex-col gap-6 rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-[0_20px_50px_-30px_rgb(16_13_34/0.35)] sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) {
          setError('Title is required');
          return;
        }
        create.mutate(
          {
            title: title.trim(),
            prompt: prompt.trim(),
            mode: draft.mode,
            brief: draft.brief,
            factCheck,
          },
          {
            onSuccess: () => {
              setTitle('');
              setPrompt('');
              setDraft({ mode: 'IDEA', brief: EMPTY_BRIEF });
              setFactCheck(false);
              setPicked(null);
              onDone();
            },
            onError: (err) => {
              // Field errors are shown next to their fields; only others go under the title.
              const fields = err instanceof ApiError ? briefErrors(err.details) : {};
              if (!Object.keys(fields).length) setError(err.message);
            },
          },
        );
      }}
    >
      <fieldset>
        <legend className="font-display text-base font-bold">Start from a template</legend>
        <p className="mt-0.5 mb-3 text-xs text-zinc-500">
          Optional. Fills the form with an example to edit. Nothing is made until you add it.
        </p>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {VIDEO_TEMPLATES.map((t) => {
            const art = TEMPLATE_ART[t.id] ?? MODE_INFO[t.mode];
            const on = picked === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setPicked(t.id);
                  setTitle(t.title);
                  setPrompt(t.prompt);
                  setDraft({ mode: t.mode, brief: videoBriefSchema.parse(t.brief) });
                  setError(null);
                  if (create.error) create.reset();
                }}
                className={`group flex flex-col gap-2 overflow-hidden rounded-xl border bg-white text-left transition focus-visible:outline-2 focus-visible:outline-indigo-600 dark:bg-zinc-900 ${on ? 'border-indigo-500 shadow-[0_0_0_3px_rgb(99_102_241/0.15)]' : 'border-zinc-200 hover:-translate-y-0.5 hover:shadow-md dark:border-zinc-800'}`}
              >
                <span
                  className="relative flex h-16 items-end overflow-hidden p-2.5 text-white"
                  style={{ background: `linear-gradient(135deg, ${art.from}, ${art.to})` }}
                >
                  <Icon
                    name={art.icon}
                    className="absolute -right-2 -bottom-3 size-16 text-white/30 transition group-hover:scale-110"
                  />
                  <Icon name={art.icon} className="size-5" />
                </span>
                <span className="px-3 pb-3">
                  <span className="block text-sm font-semibold">{t.name}</span>
                  <span className="mt-0.5 line-clamp-2 block text-xs text-zinc-500">
                    {t.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <Field
        label="Title"
        placeholder="e.g. Why do cats purr?"
        value={title}
        error={error ?? undefined}
        onChange={(e) => {
          setTitle(e.target.value);
          setError(null);
        }}
      />
      <TextareaField
        label="Prompt"
        hint={
          draft.mode === 'IDEA'
            ? 'One line is enough, e.g. “a bedtime story about a lost kite”.'
            : 'Describe the video. The details below shape it.'
        }
        value={prompt}
        onChange={(e) => {
          setPrompt(e.target.value);
        }}
      />
      <BriefEditor
        draft={draft}
        onChange={(d) => {
          setDraft(d);
          if (create.error) create.reset();
        }}
        errors={fieldErrors}
        projectId={projectId}
      />
      <FactCheckSwitch checked={factCheck} onChange={setFactCheck} />
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Adding…' : 'Add content idea'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id);
  const items = useContentItems(id);
  const [adding, setAdding] = useState(false);

  if (project.isPending) return <LoadingState label="Loading project" />;
  if (project.isError) {
    return (
      <ErrorState
        title={
          'status' in project.error && project.error.status === 404
            ? 'Project not found'
            : 'Could not load project'
        }
        onRetry={() => void project.refetch()}
      />
    );
  }
  const p = project.data;
  const archived = p.status === 'ARCHIVED';

  return (
    <>
      <Link href="/projects" className="text-sm text-zinc-500 hover:underline">
        ← Projects
      </Link>
      <PageHeader
        title={p.name}
        description={p.description || undefined}
        actions={
          <>
            <Link href={`/projects/${p.id}/chat`} className={buttonClass('secondary')}>
              Chat
            </Link>
            <Link href={`/projects/${p.id}/rules`} className={buttonClass('secondary')}>
              Rules &amp; context
            </Link>
            <Link href={`/projects/${p.id}/settings`} className={buttonClass('secondary')}>
              Settings
            </Link>
            {!archived ? (
              <Button
                onClick={() => {
                  setAdding(true);
                }}
              >
                New content idea
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone="indigo">{CATEGORY_LABELS[p.category]}</Badge>
        {p.languages.map((l) => (
          <Badge key={l}>
            {LANGUAGE_LABELS[l]}
            {l === p.defaultLanguage ? ' (default)' : ''}
          </Badge>
        ))}
        {archived ? <Badge tone="amber">Archived</Badge> : null}
      </div>
      {archived ? (
        <p className="mb-6 text-sm text-amber-800 dark:text-amber-300">
          This project is archived. Restore it from Settings to add new content.
        </p>
      ) : null}

      {adding ? (
        <NewContentItem
          projectId={p.id}
          onDone={() => {
            setAdding(false);
          }}
        />
      ) : null}

      <h2 className="mb-3 font-display text-xl font-bold">Content ideas</h2>
      {items.isPending ? (
        <LoadingState label="Loading content ideas" />
      ) : items.isError ? (
        <ErrorState message="Could not load content ideas." onRetry={() => void items.refetch()} />
      ) : items.data.items.length === 0 ? (
        <EmptyState
          title="No content ideas yet"
          description="Each idea becomes one video: researched, verified, scripted and rendered."
        />
      ) : (
        <ul className="divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {items.data.items.map((c) => (
            <li key={c.id}>
              <Link
                href={`/content/${c.id}`}
                className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.title}</p>
                  {c.prompt ? <p className="truncate text-sm text-zinc-500">{c.prompt}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-3 text-xs text-zinc-500">
                  {c.mode !== 'IDEA' ? (
                    <Badge tone="indigo">{MODE_INFO[c.mode].label}</Badge>
                  ) : null}
                  {c.brief.autopilot ? <Badge tone="green">Autopilot</Badge> : null}
                  <Badge>{STATUS_LABELS[c.status] ?? c.status}</Badge>
                  <span className="hidden sm:inline">{formatDate(c.updatedAt)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
