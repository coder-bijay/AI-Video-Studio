'use client';
import { CATEGORY_LABELS, type ContentCategory } from '@avs/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, Empty, ErrorBox, Field, Loading } from '@/components/ui';
import { MediaTray } from '@/components/media-tray';
import { VoicePicker } from '@/components/voice-picker';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Project {
  id: string;
  name: string;
  description: string | null;
  category: ContentCategory;
  status: string;
  languages: string[];
  tone: string | null;
  visualStyle: string | null;
  settings: Record<string, unknown>;
  audienceProfile: { name: string } | null;
  ruleOverrides: { id: string; version: number; override: Record<string, unknown>; ruleSet: { name: string } }[];
}
interface Item {
  id: string;
  prompt: string;
  topic: string | null;
  contentType: string | null;
  status: string;
  riskLevel: string | null;
  createdAt: string;
}
interface Resolved {
  settings: Record<string, unknown>;
  rules: string[];
  rejectedOverrides: string[];
  inheritedRuleSets: { id: string; name: string; version: number }[];
}

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const [prompt, setPrompt] = useState('');
  const [media, setMedia] = useState<string[]>([]);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [overrideJson, setOverrideJson] = useState('{\n  "tone": "calm",\n  "extraRules": ["Mention one fun fact per scene"]\n}');
  const [ruleSetId, setRuleSetId] = useState('');

  const project = useQuery({ queryKey: ['project', id], queryFn: () => api.get<Project>(`/projects/${id}`) });
  const items = useQuery({ queryKey: ['items', id], queryFn: () => api.get<{ items: Item[] }>(`/projects/${id}/content-items?take=50`) });
  const resolved = useQuery({ queryKey: ['resolved', id], queryFn: () => api.get<Resolved>(`/projects/${id}/resolved-settings`) });

  const create = useMutation({
    mutationFn: () => api.post<{ item: Item; jobId: string }>(`/projects/${id}/content-items`, { prompt, attachmentAssetIds: media }),
    onSuccess: (r) => router.push(`/content/${r.item.id}?job=${r.jobId}`),
    onError: (e) => toast('error', errorText(e)),
  });
  const archive = useMutation({
    mutationFn: () => api.del(`/projects/${id}`),
    onSuccess: () => router.push('/projects'),
  });
  const saveOverride = useMutation({
    mutationFn: () => api.put(`/projects/${id}/rule-overrides`, { ruleSetId, override: JSON.parse(overrideJson) as object }),
    onSuccess: () => {
      toast('success', 'Override saved as a new version');
      void qc.invalidateQueries({ queryKey: ['resolved', id] });
      void qc.invalidateQueries({ queryKey: ['project', id] });
    },
    onError: (e) => toast('error', errorText(e)),
  });

  if (project.isLoading) return <Loading />;
  if (project.error) return <ErrorBox error={project.error} />;
  const p = project.data!;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/projects" className="text-sm text-muted">
            ← Projects
          </Link>
          <h1 className="text-2xl font-semibold">{p.name}</h1>
          <p className="text-sm text-muted">{p.description}</p>
          <div className="mt-2 flex gap-2">
            <Badge tone="blue">{CATEGORY_LABELS[p.category]}</Badge>
            <Badge tone="gray">{p.audienceProfile?.name ?? 'No audience profile'}</Badge>
          </div>
        </div>
        {p.status !== 'ARCHIVED' && (
          <Button variant="secondary" onClick={() => setArchiveOpen(true)}>
            Archive
          </Button>
        )}
      </div>

      <Card title="New video idea">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <textarea
            aria-label="What should the video be about?"
            className="input min-h-24"
            placeholder="e.g. 5 surprising facts about how cats see at night"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <MediaTray compact projectId={id} value={media} onChange={setMedia} onBusyChange={setMediaBusy} />
          <Button type="submit" disabled={prompt.trim().length < 3 || mediaBusy} loading={create.isPending}>
            Start
          </Button>
        </form>
      </Card>

      <Card title="Content items">
        {items.isLoading ? (
          <Loading />
        ) : !items.data?.items.length ? (
          <Empty title="No ideas yet">Describe a video above to get started.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {items.data.items.map((i) => (
              <li key={i.id}>
                <Link href={`/content/${i.id}`} className="flex items-center justify-between gap-3 py-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{i.topic ?? i.prompt}</p>
                    <p className="text-xs text-muted">{fmtDate(i.createdAt)}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {i.contentType && <Badge tone="gray">{i.contentType}</Badge>}
                    {i.riskLevel && <Badge>{i.riskLevel}</Badge>}
                    <Badge tone="blue">{i.status}</Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <VoicePicker scope="project" id={p.id} projectId={p.id} languages={p.languages} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Effective settings (inherited + overrides)">
          {resolved.data && (
            <div className="space-y-3 text-sm">
              <dl className="grid grid-cols-2 gap-2">
                {Object.entries(resolved.data.settings).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd>{Array.isArray(v) ? v.join(', ') || '—' : String(v ?? '—')}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <p className="label">Rules applied (mandatory first)</p>
                <ol className="list-decimal space-y-1 pl-5">
                  {resolved.data.rules.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ol>
              </div>
              {resolved.data.rejectedOverrides.length > 0 && (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Ignored overrides: {resolved.data.rejectedOverrides.join(', ')}</p>
              )}
            </div>
          )}
        </Card>
        <Card title="Project rule override">
          <div className="space-y-3">
            <Field label="Rule set">
              <select className="input" value={ruleSetId} onChange={(e) => setRuleSetId(e.target.value)}>
                <option value="">Select…</option>
                {resolved.data?.inheritedRuleSets.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} v{r.version}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Override (JSON — tone, visualStyle, targetDurationSec, extraRules, voiceId, hashtags, cta)">
              <textarea className="input min-h-32 font-mono text-xs" value={overrideJson} onChange={(e) => setOverrideJson(e.target.value)} />
            </Field>
            <p className="text-xs text-muted">Overrides can refine settings but never weaken safety or verification.</p>
            <Button disabled={!ruleSetId} loading={saveOverride.isPending} onClick={() => saveOverride.mutate()}>
              Save override
            </Button>
            {p.ruleOverrides.length > 0 && <p className="text-xs text-muted">{p.ruleOverrides.length} override version(s) recorded.</p>}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={archiveOpen}
        title="Archive project?"
        confirmLabel="Archive"
        loading={archive.isPending}
        onClose={() => setArchiveOpen(false)}
        onConfirm={() => archive.mutate()}
      >
        Archived projects keep all research, scripts and approved videos. You can still view them under “Show archived”.
      </ConfirmDialog>
    </div>
  );
}
