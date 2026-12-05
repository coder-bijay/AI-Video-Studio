'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DeleteAccount } from '@/components/delete-account';
import { SetupNotice } from '@/components/setup-notice';
import { Badge, Button, Card, Empty, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { useGlobalSettings } from '@/lib/setup';
import { errorText, useUI } from '@/lib/store';

interface RuleSet {
  id: string;
  name: string;
  version: number;
  rules: string[];
  active: boolean;
}
interface Audience {
  id: string;
  name: string;
  version: number;
  ageMin: number | null;
  ageMax: number | null;
  readingLevel: string | null;
  tone: string | null;
  safetyRules: string[];
}

/** Phase 3 — global settings, versioned content rules, audience profiles. */
export default function SettingsPage() {
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const global = useGlobalSettings();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api.get<RuleSet[]>('/content-rules') });
  const audiences = useQuery({ queryKey: ['audiences'], queryFn: () => api.get<Audience[]>('/audience-profiles') });

  const [ruleDraft, setRuleDraft] = useState<{ id?: string; name: string; text: string; active: boolean }>({ name: '', text: '', active: true });
  const [aud, setAud] = useState({ name: '', ageMin: '', ageMax: '', readingLevel: '', tone: '', safetyRules: '' });

  const saveRules = useMutation({
    mutationFn: () => {
      const body = {
        name: ruleDraft.name,
        rules: ruleDraft.text
          .split('\n')
          .map((r) => r.trim())
          .filter(Boolean),
        active: ruleDraft.active,
      };
      return ruleDraft.id ? api.patch(`/content-rules/${ruleDraft.id}`, body) : api.post('/content-rules', body);
    },
    onSuccess: () => {
      toast('success', 'Rules saved as a new version');
      setRuleDraft({ name: '', text: '', active: true });
      void qc.invalidateQueries({ queryKey: ['rules'] });
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const saveAud = useMutation({
    mutationFn: () =>
      api.post('/audience-profiles', {
        name: aud.name,
        ageMin: aud.ageMin ? Number(aud.ageMin) : undefined,
        ageMax: aud.ageMax ? Number(aud.ageMax) : undefined,
        readingLevel: aud.readingLevel || undefined,
        tone: aud.tone || undefined,
        safetyRules: aud.safetyRules.split('\n').filter(Boolean),
      }),
    onSuccess: () => {
      toast('success', 'Audience profile created');
      setAud({ name: '', ageMin: '', ageMax: '', readingLevel: '', tone: '', safetyRules: '' });
      void qc.invalidateQueries({ queryKey: ['audiences'] });
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <Card title="Platform defaults">
        {global.data && (
          <dl className="grid gap-3 text-sm md:grid-cols-3">
            <div>
              <dt className="label">Verification policy</dt>
              <dd>{global.data.policyVersion}</dd>
            </div>
            <div>
              <dt className="label">Text AI</dt>
              <dd>
                {global.data.providers.text.name === 'mock' ? 'Demo mode (no AI key)' : `${global.data.providers.text.name} / ${global.data.providers.text.model}`}
              </dd>
            </div>
            <div>
              <dt className="label">Voice</dt>
              <dd>{!global.data.providers.voice.configured ? 'Not configured (silent)' : global.data.providers.voice.name === 'macos-say' ? 'macOS voices (free)' : 'ElevenLabs'}</dd>
            </div>
            <div>
              <dt className="label">Output</dt>
              <dd>
                {String(global.data.output.width)}×{String(global.data.output.height)} @ {String(global.data.output.fps)}fps
              </dd>
            </div>
            <div>
              <dt className="label">Source search</dt>
              <dd>{global.data.providers.search?.name === 'none' ? 'Off (add links by hand)' : (global.data.providers.search?.name ?? '—')}</dd>
            </div>
            <div>
              <dt className="label">File storage</dt>
              <dd>{global.data.providers.storage?.configured === false ? 'Not set up' : 'Ready'}</dd>
            </div>
          </dl>
        )}
        <div className="mt-4">
          <SetupNotice />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Content rules (versioned)">
          {!rules.data?.length ? (
            <Empty title="No rule sets" />
          ) : (
            <ul className="mb-5 space-y-3">
              {rules.data.map((r) => (
                <li key={r.id} className={`rounded-lg border border-line p-3 text-sm ${r.active ? '' : 'opacity-60'}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-medium">
                      {r.name} <span className="text-muted">v{r.version}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge tone={r.active ? 'green' : 'gray'}>{r.active ? 'ACTIVE' : 'INACTIVE'}</Badge>
                      {r.active && (
                        <Button variant="ghost" onClick={() => setRuleDraft({ id: r.id, name: r.name, text: r.rules.join('\n'), active: true })}>
                          Edit
                        </Button>
                      )}
                    </div>
                  </div>
                  <ul className="mt-2 list-disc pl-5 text-xs text-muted">
                    {r.rules.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-3 border-t border-line pt-4">
            <Field label={ruleDraft.id ? 'Editing (saves version N+1)' : 'New rule set name'}>
              <input
                className="input"
                disabled={!!ruleDraft.id}
                value={ruleDraft.name}
                onChange={(e) => setRuleDraft({ ...ruleDraft, name: e.target.value })}
              />
            </Field>
            <Field label="Rules (one per line)">
              <textarea className="input min-h-28" value={ruleDraft.text} onChange={(e) => setRuleDraft({ ...ruleDraft, text: e.target.value })} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={ruleDraft.active} onChange={(e) => setRuleDraft({ ...ruleDraft, active: e.target.checked })} /> Active
            </label>
            <div className="flex gap-2">
              <Button disabled={!ruleDraft.name || !ruleDraft.text.trim()} loading={saveRules.isPending} onClick={() => saveRules.mutate()}>
                Save
              </Button>
              {ruleDraft.id && (
                <Button variant="secondary" onClick={() => setRuleDraft({ name: '', text: '', active: true })}>
                  Cancel
                </Button>
              )}
            </div>
          </div>
        </Card>

        <Card title="Audience profiles">
          <ul className="mb-5 space-y-2">
            {audiences.data?.map((a) => (
              <li key={a.id} className="rounded-lg border border-line p-3 text-sm">
                <span className="font-medium">{a.name}</span> <span className="text-muted">v{a.version}</span>
                <p className="text-xs text-muted">
                  Ages {a.ageMin ?? '?'}–{a.ageMax ?? '?'} · {a.readingLevel ?? 'any level'} · {a.tone ?? 'default tone'}
                </p>
                {a.safetyRules.length > 0 && <p className="text-xs">Safety: {a.safetyRules.join('; ')}</p>}
              </li>
            ))}
          </ul>
          <form
            className="grid grid-cols-2 gap-3 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveAud.mutate();
            }}
          >
            <Field label="Name">
              <input className="input" required value={aud.name} onChange={(e) => setAud({ ...aud, name: e.target.value })} />
            </Field>
            <Field label="Reading level">
              <input className="input" value={aud.readingLevel} onChange={(e) => setAud({ ...aud, readingLevel: e.target.value })} />
            </Field>
            <Field label="Age min">
              <input className="input" type="number" min={0} value={aud.ageMin} onChange={(e) => setAud({ ...aud, ageMin: e.target.value })} />
            </Field>
            <Field label="Age max">
              <input className="input" type="number" min={0} value={aud.ageMax} onChange={(e) => setAud({ ...aud, ageMax: e.target.value })} />
            </Field>
            <Field label="Tone">
              <input className="input" value={aud.tone} onChange={(e) => setAud({ ...aud, tone: e.target.value })} />
            </Field>
            <Field label="Safety rules (one per line)">
              <textarea className="input" value={aud.safetyRules} onChange={(e) => setAud({ ...aud, safetyRules: e.target.value })} />
            </Field>
            <div className="col-span-2">
              <Button type="submit" loading={saveAud.isPending}>
                Add profile
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <DeleteAccount />
    </div>
  );
}
