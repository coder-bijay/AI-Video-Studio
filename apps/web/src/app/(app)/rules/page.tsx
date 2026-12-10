'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { TextareaField } from '@/components/ui/select';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import { type RulesLayer, useCreateRuleSet, useRuleSets } from '@/features/rules/api';
import { RulesEditor, violationErrors } from '@/features/rules/rules-editor';
import { formatDate } from '@/lib/labels';

function NewRuleSet({ onCancel }: { onCancel: () => void }) {
  const router = useRouter();
  const create = useCreateRuleSet();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState<RulesLayer>({});
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  return (
    <form
      noValidate
      className="mb-8 flex max-w-2xl flex-col gap-5 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-5 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) {
          setError('Name is required');
          return;
        }
        setError(null);
        setFieldErrors({});
        create.mutate(
          { name: name.trim(), description, rules, note: 'Initial version' },
          {
            onSuccess: (s) => {
              router.push(`/rules/${s.id}`);
            },
            onError: (err) => {
              if (err instanceof ApiError) {
                setFieldErrors(violationErrors(err.details));
                setError(err.message);
              } else setError('Could not create the rule set.');
            },
          },
        );
      }}
    >
      <h2 className="text-lg font-semibold">New rule set</h2>
      <Field
        label="Name"
        placeholder="e.g. House style"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <TextareaField
        label="Description"
        value={description}
        onChange={(e) => {
          setDescription(e.target.value);
        }}
      />
      <RulesEditor value={rules} onChange={setRules} errors={fieldErrors} />
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <p className="text-sm text-zinc-500">
        New rule sets start inactive. Activate one to apply it to all projects.
      </p>
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create rule set'}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function RulesPage() {
  const sets = useRuleSets();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title="Content rules"
        icon="shield"
        description="Global rules applied to every project, on top of the platform policy."
        actions={
          creating ? null : (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              New rule set
            </Button>
          )
        }
      />
      {creating ? (
        <NewRuleSet
          onCancel={() => {
            setCreating(false);
          }}
        />
      ) : null}
      {sets.isPending ? (
        <LoadingState label="Loading rule sets" />
      ) : sets.isError ? (
        <ErrorState message="Could not load rule sets." onRetry={() => void sets.refetch()} />
      ) : sets.data.length === 0 ? (
        <EmptyState
          icon="shield"
          title="No rule sets yet"
          description="Projects already follow the platform policy. Add a rule set for your own style or stricter checks."
        />
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {sets.data.map((s) => (
            <li key={s.id}>
              <Link
                href={`/rules/${s.id}`}
                className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <span className="font-medium">{s.name}</span>
                {s.active ? (
                  <Badge tone="green">Active · v{s.activeVersion}</Badge>
                ) : (
                  <Badge>Inactive</Badge>
                )}
                <span className="text-sm text-zinc-500">
                  {s.latestVersion} version{s.latestVersion === 1 ? '' : 's'}
                </span>
                <span className="ml-auto text-sm text-zinc-500">
                  Updated {formatDate(s.updatedAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
