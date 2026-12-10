'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { useProject } from '@/features/projects/api';
import {
  type ResolvedContext,
  type RulesLayer,
  useProjectOverride,
  useResolvedContext,
  useSaveProjectOverride,
} from '@/features/rules/api';
import {
  formatRuleValue,
  LAYER_KIND_LABELS,
  LAYER_TONES,
  RULE_FIELD_LABELS,
  SECTION_LABELS,
} from '@/features/rules/format';
import { RulesEditor, violationErrors } from '@/features/rules/rules-editor';
import { RulesSummary } from '@/features/rules/rules-summary';
import { formatDate, LANGUAGE_LABELS } from '@/lib/labels';

function EffectiveRules({ ctx }: { ctx: ResolvedContext }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold">Effective rules</h2>
      <p className="mt-1 mb-3 flex flex-wrap items-center gap-1.5 text-sm text-zinc-500">
        Applied in order:
        {ctx.layers.map((l, i) => (
          <span key={l.id} className="inline-flex items-center gap-1.5">
            {i > 0 ? <span aria-hidden>→</span> : null}
            <Badge tone={LAYER_TONES[l.kind]}>{l.label}</Badge>
          </span>
        ))}
      </p>
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-900">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Rule
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Value
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Set by
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {(Object.keys(ctx.rules) as (keyof ResolvedContext['rules'])[]).flatMap((section) =>
              Object.entries(ctx.rules[section]).map(([k, v]) => {
                const path = `${section}.${k}`;
                const src = ctx.provenance[path];
                const overridden = src && src.kind !== 'platform';
                return (
                  <tr
                    key={path}
                    className={overridden ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''}
                  >
                    <th
                      scope="row"
                      className="px-4 py-2 font-normal text-zinc-600 dark:text-zinc-400"
                    >
                      {SECTION_LABELS[section]} · {RULE_FIELD_LABELS[path] ?? k}
                    </th>
                    <td className="max-w-md px-4 py-2 break-words">{formatRuleValue(v)}</td>
                    <td className="px-4 py-2">
                      {src ? (
                        <Badge tone={LAYER_TONES[src.kind]}>
                          {src.kind === 'platform' ? 'Inherited · platform' : src.label}
                        </Badge>
                      ) : (
                        <Badge>{LAYER_KIND_LABELS.platform}</Badge>
                      )}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Defaults({ ctx }: { ctx: ResolvedContext }) {
  const rows: [string, string][] = [
    ['Channel', ctx.defaults.channelName || '—'],
    ['Language', LANGUAGE_LABELS[ctx.defaults.language]],
    ['Duration', `${String(ctx.defaults.durationSec)} seconds`],
    ['Visual style', ctx.defaults.visualStyle || '—'],
    ['Tone', ctx.defaults.tone || '—'],
    ['Audience', ctx.audience ? `${ctx.audience.name} (v${String(ctx.audience.version)})` : 'None'],
  ];
  return (
    <section className="mb-10">
      <h2 className="mb-3 text-lg font-semibold">Generation defaults</h2>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function OverrideEditor({
  projectId,
  initial,
  archived,
}: {
  projectId: string;
  initial: RulesLayer;
  archived: boolean;
}) {
  const save = useSaveProjectOverride(projectId);
  const [rules, setRules] = useState<RulesLayer>(initial);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  return (
    <form
      noValidate
      className="flex max-w-2xl flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        setFieldErrors({});
        setSaved(false);
        save.mutate(
          { override: rules, note },
          {
            onSuccess: () => {
              setNote('');
              setSaved(true);
            },
            onError: (err) => {
              if (err instanceof ApiError) {
                setFieldErrors(violationErrors(err.details));
                setError(err.message);
              } else setError('Could not save the override.');
            },
          },
        );
      }}
    >
      <RulesEditor
        value={rules}
        onChange={(r) => {
          setRules(r);
          setSaved(false);
        }}
        errors={fieldErrors}
      />
      <Field
        label="What changed?"
        placeholder="Optional note"
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending || archived}>
          {save.isPending ? 'Saving…' : 'Save override'}
        </Button>
        {archived ? (
          <span className="text-sm text-zinc-500">Restore the project to change its rules.</span>
        ) : null}
        {saved ? (
          <span role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            Saved as a new version
          </span>
        ) : null}
      </div>
    </form>
  );
}

export default function ProjectRulesPage() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id);
  const ctx = useResolvedContext(id);
  const override = useProjectOverride(id);

  if (project.isPending || ctx.isPending || override.isPending)
    return <LoadingState label="Loading rules" />;
  if (project.isError || ctx.isError || override.isError)
    return (
      <ErrorState
        message="Could not load this project's rules."
        onRetry={() => {
          void project.refetch();
          void ctx.refetch();
          void override.refetch();
        }}
      />
    );
  const current = override.data.current;

  return (
    <>
      <Link href={`/projects/${id}`} className="text-sm text-zinc-500 hover:underline">
        ← {project.data.name}
      </Link>
      <PageHeader
        title="Rules & context"
        icon="shield"
        description="What every generation in this project runs under. Inherited values come from the platform, active global rules and the audience."
      />
      <EffectiveRules ctx={ctx.data} />
      <Defaults ctx={ctx.data} />
      <section className="mb-10">
        <h2 className="text-lg font-semibold">Project override</h2>
        <p className="mt-1 mb-4 text-sm text-zinc-500">
          Leave a field blank to inherit it. Safety and verification can only be made stricter.
          {current ? ` Current: v${String(current.version)}.` : ''}
        </p>
        <OverrideEditor
          projectId={id}
          initial={current?.override ?? {}}
          archived={project.data.status === 'ARCHIVED'}
        />
      </section>
      {override.data.history.length ? (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Override history</h2>
          <ol className="flex flex-col gap-3">
            {override.data.history.map((h) => (
              <li
                key={h.id}
                className="rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-4 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="mb-2 flex flex-wrap gap-2 text-sm">
                  <span className="font-medium">Version {h.version}</span>
                  <span className="text-zinc-500">{formatDate(h.createdAt)}</span>
                  {h.note ? <span className="text-zinc-500">· {h.note}</span> : null}
                </div>
                <RulesSummary rules={h.override} />
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </>
  );
}
