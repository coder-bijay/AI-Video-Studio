'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import {
  type RuleSet,
  type RulesLayer,
  useActivateRuleSet,
  useAddRuleSetVersion,
  useRuleSet,
} from '@/features/rules/api';
import { RulesEditor, violationErrors } from '@/features/rules/rules-editor';
import { RulesSummary } from '@/features/rules/rules-summary';
import { formatDate } from '@/lib/labels';

function NewVersion({ set, onDone }: { set: RuleSet; onDone: () => void }) {
  const add = useAddRuleSetVersion(set.id);
  const [rules, setRules] = useState<RulesLayer>(set.versions[0]?.rules ?? {});
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const submit = (activate: boolean) => {
    setError(null);
    setFieldErrors({});
    add.mutate(
      { rules, note, activate },
      {
        onSuccess: onDone,
        onError: (err) => {
          if (err instanceof ApiError) {
            setFieldErrors(violationErrors(err.details));
            setError(err.message);
          } else setError('Could not save the new version.');
        },
      },
    );
  };

  return (
    <form
      noValidate
      className="mb-8 flex max-w-2xl flex-col gap-5 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-5 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <div>
        <h2 className="text-lg font-semibold">New version (v{set.latestVersion + 1})</h2>
        <p className="text-sm text-zinc-500">
          Saved versions never change. Projects keep using the active version until you activate
          another.
        </p>
      </div>
      <RulesEditor value={rules} onChange={setRules} errors={fieldErrors} />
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
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={add.isPending}
          onClick={() => {
            submit(true);
          }}
        >
          Save and activate
        </Button>
        <Button type="submit" variant="secondary" disabled={add.isPending}>
          Save as draft
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function RuleSetPage() {
  const { id } = useParams<{ id: string }>();
  const set = useRuleSet(id);
  const activate = useActivateRuleSet(id);
  const [editing, setEditing] = useState(false);

  if (set.isPending) return <LoadingState label="Loading rule set" />;
  if (set.isError) {
    const missing = set.error instanceof ApiError && set.error.status === 404;
    return (
      <ErrorState
        title={missing ? 'Rule set not found' : undefined}
        message={missing ? undefined : 'Could not load the rule set.'}
      />
    );
  }
  const s = set.data;

  return (
    <>
      <Link href="/rules" className="text-sm text-zinc-500 hover:underline">
        ← Content rules
      </Link>
      <PageHeader
        title={s.name}
        icon="shield"
        description={s.description || undefined}
        actions={
          <>
            {s.active ? (
              <Button
                variant="secondary"
                disabled={activate.isPending}
                onClick={() => {
                  activate.mutate(null);
                }}
              >
                Deactivate
              </Button>
            ) : null}
            {editing ? null : (
              <Button
                onClick={() => {
                  setEditing(true);
                }}
              >
                Edit rules
              </Button>
            )}
          </>
        }
      />
      <p className="mb-6 flex items-center gap-2 text-sm">
        Status:{' '}
        {s.active ? (
          <Badge tone="green">Active · v{s.activeVersion}</Badge>
        ) : (
          <Badge>Inactive</Badge>
        )}
      </p>
      {editing ? (
        <NewVersion
          key={s.latestVersion}
          set={s}
          onDone={() => {
            setEditing(false);
          }}
        />
      ) : null}
      {activate.isError ? <ErrorState message={activate.error.message} /> : null}
      <h2 className="mb-3 text-lg font-semibold">Version history</h2>
      <ol className="flex flex-col gap-3">
        {s.versions.map((v) => {
          const isActive = s.active && s.activeVersion === v.version;
          return (
            <li
              key={v.id}
              className="rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-4 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="font-medium">Version {v.version}</span>
                {isActive ? <Badge tone="green">Active</Badge> : null}
                <span className="text-sm text-zinc-500">{formatDate(v.createdAt)}</span>
                {v.note ? <span className="text-sm text-zinc-500">· {v.note}</span> : null}
                {isActive ? null : (
                  <Button
                    variant="secondary"
                    className="ml-auto"
                    disabled={activate.isPending}
                    onClick={() => {
                      activate.mutate(v.version);
                    }}
                  >
                    Activate v{v.version}
                  </Button>
                )}
              </div>
              <RulesSummary rules={v.rules} />
            </li>
          );
        })}
      </ol>
    </>
  );
}
