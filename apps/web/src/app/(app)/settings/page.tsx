'use client';

import { ApiError } from '@uvs/api-client';
import { LANGUAGES, type Language } from '@uvs/shared-types';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { SelectField, TextareaField } from '@/components/ui/select';
import { ErrorState, LoadingState, PageHeader } from '@/components/ui/states';
import {
  usePlatformPolicy,
  useSaveWorkspaceSettings,
  useWorkspaceSettings,
  type WorkspaceSettings,
} from '@/features/rules/api';
import { formatRuleValue, RULE_FIELD_LABELS, SECTION_LABELS } from '@/features/rules/format';
import { LANGUAGE_LABELS } from '@/lib/labels';

function SettingsForm({ initial }: { initial: WorkspaceSettings }) {
  const save = useSaveWorkspaceSettings();
  const [v, setV] = useState({
    ...initial,
    defaultDurationSec: String(initial.defaultDurationSec),
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const duration = Number(v.defaultDurationSec);
  const durationError =
    /^\d+$/.test(v.defaultDurationSec) && duration >= 10 && duration <= 600
      ? undefined
      : 'Between 10 and 600 seconds';
  const update = (patch: Partial<typeof v>) => {
    setV({ ...v, ...patch });
    setSaved(false);
  };

  return (
    <form
      className="flex max-w-2xl flex-col gap-5 rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-[0_1px_2px_rgb(16_13_34/0.04)] dark:border-zinc-800 dark:bg-zinc-900"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (durationError) return;
        setError(null);
        save.mutate(
          {
            channelName: v.channelName,
            channelDescription: v.channelDescription,
            defaultLanguage: v.defaultLanguage,
            defaultDurationSec: duration,
            defaultVisualStyle: v.defaultVisualStyle,
          },
          {
            onSuccess: () => {
              setSaved(true);
            },
            onError: (err) => {
              setError(err instanceof ApiError ? err.message : 'Could not save settings.');
            },
          },
        );
      }}
    >
      <div>
        <h2 className="font-display text-lg font-bold">Workspace defaults</h2>
        <p className="mt-0.5 text-sm text-zinc-500">New projects start from these.</p>
      </div>
      <Field
        label="Channel name"
        value={v.channelName}
        onChange={(e) => {
          update({ channelName: e.target.value });
        }}
      />
      <TextareaField
        label="Channel description"
        value={v.channelDescription}
        onChange={(e) => {
          update({ channelDescription: e.target.value });
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Default language"
          value={v.defaultLanguage}
          onChange={(e) => {
            update({ defaultLanguage: e.target.value as Language });
          }}
        >
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_LABELS[l]}
            </option>
          ))}
        </SelectField>
        <Field
          label="Default duration (seconds)"
          inputMode="numeric"
          value={v.defaultDurationSec}
          error={durationError}
          onChange={(e) => {
            update({ defaultDurationSec: e.target.value });
          }}
        />
      </div>
      <TextareaField
        label="Default visual style"
        hint="Used when a project does not set its own."
        value={v.defaultVisualStyle}
        onChange={(e) => {
          update({ defaultVisualStyle: e.target.value });
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending || !!durationError}>
          {save.isPending ? 'Saving…' : 'Save settings'}
        </Button>
        {saved ? (
          <span role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            Saved
          </span>
        ) : null}
      </div>
    </form>
  );
}

function PlatformPolicy() {
  const policy = usePlatformPolicy();
  if (policy.isPending) return <LoadingState label="Loading platform policy" />;
  if (policy.isError) return <ErrorState message="Could not load the platform policy." />;
  return (
    <section className="mt-10 max-w-2xl">
      <h2 className="font-display text-lg font-bold">Platform policy</h2>
      <p className="mt-1 mb-4 text-sm text-zinc-500">
        Applies to every project ({policy.data.version}). Rules, audiences and projects can make
        these stricter but never weaker.
      </p>
      <dl className="divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white text-sm dark:bg-zinc-900 dark:divide-zinc-800 dark:border-zinc-800">
        {(['safety', 'verification', 'disclosure'] as const).flatMap((section) =>
          Object.entries(policy.data.rules[section]).map(([k, val]) => (
            <div
              key={`${section}.${k}`}
              className="grid grid-cols-1 gap-1 px-4 py-2.5 sm:grid-cols-[14rem_1fr]"
            >
              <dt className="text-zinc-500">
                {SECTION_LABELS[section]} · {RULE_FIELD_LABELS[`${section}.${k}`] ?? k}
              </dt>
              <dd>{formatRuleValue(val)}</dd>
            </div>
          )),
        )}
      </dl>
    </section>
  );
}

export default function SettingsPage() {
  const settings = useWorkspaceSettings();
  return (
    <>
      <PageHeader
        title="Settings"
        icon="settings"
        description="Workspace defaults every project starts from."
      />
      {settings.isPending ? (
        <LoadingState label="Loading settings" />
      ) : settings.isError ? (
        <ErrorState message="Could not load settings." onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsForm initial={settings.data} />
      )}
      <PlatformPolicy />
    </>
  );
}
