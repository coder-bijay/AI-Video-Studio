'use client';
import { TEMPLATE_IDS, type StructuredScript, type TemplateId } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { ApiError } from '@avs/api-client';
import { errorText, useUI } from '@/lib/store';
import type { ContentItem, Gate, Report, ScriptVersion } from './types';

const TEMPLATE_LABELS: Record<TemplateId, string> = {
  clean: 'Clean (dark, soft fades)',
  bold: 'Bold (high contrast, hard cuts)',
  kids: 'Kids (bright, boxed text)',
};

/** Phase 7 — Script Studio: generate (gated), scene editor, language variants, versions, claim links. */
export function ScriptPanel({ item, onChange, onVideo }: { item: ContentItem; onChange: () => void; onVideo: (videoId: string, jobId: string) => void }) {
  const toast = useUI((s) => s.toast);
  const [lang, setLang] = useState(item.languages[0] ?? 'en');
  const [job, setJob] = useState<string | null>(null);
  const progress = useJob(job, onChange);
  const gate = useQuery({ queryKey: ['gate', item.id], queryFn: () => api.get<Gate>(`/content-items/${item.id}/gate`) });
  const reportId = item.researchReports[0]?.id;
  const report = useQuery({ queryKey: ['report', reportId], queryFn: () => api.get<Report>(`/research-reports/${reportId}`), enabled: !!reportId });
  const claimText = useMemo(() => new Map(report.data?.claims.map((c) => [c.id, c.text]) ?? []), [report.data]);

  const versions = (item.scripts[0]?.versions ?? []).filter((v) => v.language === lang);
  const [selId, setSelId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string>('');
  const sel = versions.find((v) => v.id === selId) ?? versions[0];
  const cmp = versions.find((v) => v.id === compareId);
  const [draft, setDraft] = useState<StructuredScript | null>(null);
  useEffect(() => setDraft(sel ? structuredClone(sel.content) : null), [sel?.id]);

  const generate = useMutation({
    mutationFn: () => api.post<{ jobId: string }>(`/content-items/${item.id}/scripts/generate`, { language: lang }),
    onSuccess: (r) => setJob(r.jobId),
    onError: (e) =>
      toast(
        'error',
        e instanceof ApiError && (e.body as { blockers?: unknown[] })?.blockers ? 'Blocked by the verification gate — see Verification tab' : errorText(e),
      ),
  });
  const save = useMutation({
    mutationFn: () => api.patch<ScriptVersion>(`/script-versions/${sel!.id}`, { content: draft }),
    onSuccess: (v) => {
      toast('success', `Saved as version ${v.version}`);
      setSelId(v.id);
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const [render, setRender] = useState<{ template: TemplateId; captions: boolean; titleCard: boolean }>({
    template: 'clean',
    captions: true,
    titleCard: true,
  });
  const video = useMutation({
    mutationFn: () => api.post<{ videoId: string; jobId: string }>(`/script-versions/${sel!.id}/generate-video`, render),
    onSuccess: (r) => onVideo(r.videoId, r.jobId),
    onError: (e) => toast('error', errorText(e)),
  });

  const setScene = (i: number, patch: Partial<StructuredScript['scenes'][number]>) =>
    setDraft((d) => d && { ...d, scenes: d.scenes.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const dirty = draft && sel && JSON.stringify(draft) !== JSON.stringify(sel.content);
  const total = draft?.scenes.reduce((a, s) => a + s.durationSec, 0) ?? 0;

  return (
    <div className="space-y-6">
      <Card
        title="Script"
        actions={
          <div className="flex gap-1" role="tablist" aria-label="Language">
            {item.languages.map((l) => (
              <Button
                key={l}
                role="tab"
                aria-selected={l === lang}
                variant={l === lang ? 'primary' : 'secondary'}
                onClick={() => {
                  setLang(l);
                  setSelId(null);
                }}
              >
                {l === 'ne' ? 'नेपाली' : 'English'}
              </Button>
            ))}
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!gate.data?.allowed} loading={generate.isPending} onClick={() => generate.mutate()}>
            {versions.length ? 'Regenerate (new version)' : 'Generate script'}
          </Button>
          {!gate.data?.allowed && <span className="text-sm text-rose-700">Gate blocked: {gate.data?.blockers[0]?.reason}</span>}
          {versions.length > 0 && (
            <select className="input w-auto" value={sel?.id} onChange={(e) => setSelId(e.target.value)} aria-label="Version">
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version} · {v.status.toLowerCase()} · {fmtDate(v.createdAt)}
                </option>
              ))}
            </select>
          )}
          {versions.length > 1 && (
            <select className="input w-auto" value={compareId} onChange={(e) => setCompareId(e.target.value)} aria-label="Compare with">
              <option value="">Compare with…</option>
              {versions
                .filter((v) => v.id !== sel?.id)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version}
                  </option>
                ))}
            </select>
          )}
        </div>
        <div className="mt-3">
          <Progress job={progress} />
        </div>
      </Card>

      {!draft ? (
        <Empty title="No script yet">Once the gate is open, generate a structured, timed script.</Empty>
      ) : (
        <>
          <Card
            title={draft.title}
            actions={
              <span className="text-xs text-muted">
                {draft.scenes.length} scenes · {total}s
              </span>
            }
          >
            <div className="grid gap-3 md:grid-cols-2">
              <label>
                <span className="label">Hook</span>
                <input className="input" value={draft.hook} onChange={(e) => setDraft({ ...draft, hook: e.target.value })} />
              </label>
              <label>
                <span className="label">CTA</span>
                <input className="input" value={draft.cta} onChange={(e) => setDraft({ ...draft, cta: e.target.value })} />
              </label>
              <label className="md:col-span-2">
                <span className="label">Caption / hashtags</span>
                <input className="input" value={`${draft.metadata.caption} ${draft.metadata.hashtags.join(' ')}`} readOnly />
              </label>
            </div>
          </Card>

          <ol className="space-y-3">
            {draft.scenes.map((s, i) => {
              const before = cmp?.content.scenes.find((x) => x.order === s.order);
              const factual = s.claimIds.length > 0;
              return (
                <li key={s.order} className="rounded-xl border border-line bg-white p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold">Scene {s.order}</span>
                    <Badge tone="gray">{s.mode}</Badge>
                    {factual ? (
                      s.claimIds.map((id) => (
                        <span key={id} title={claimText.get(id)}>
                          <Badge tone="green">{`✓ ${claimText.get(id)?.slice(0, 40) ?? id}`}</Badge>
                        </span>
                      ))
                    ) : (
                      <Badge tone="gray">NO FACTUAL CLAIMS</Badge>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-6">
                    <label className="md:col-span-4">
                      <span className="label">Narration</span>
                      <textarea className="input min-h-16" value={s.narration} onChange={(e) => setScene(i, { narration: e.target.value })} />
                      {factual && s.narration !== sel?.content.scenes[i]?.narration && (
                        <span className="text-xs text-amber-700">Changing factual narration — make sure it still matches the verified claim.</span>
                      )}
                    </label>
                    <label className="md:col-span-1">
                      <span className="label">Seconds</span>
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={120}
                        value={s.durationSec}
                        onChange={(e) => setScene(i, { durationSec: Number(e.target.value) })}
                      />
                    </label>
                    <label className="md:col-span-1">
                      <span className="label">Mode</span>
                      <select className="input" value={s.mode} onChange={(e) => setScene(i, { mode: e.target.value as typeof s.mode })}>
                        <option>TEMPLATE_MOTION</option>
                        <option>AI_IMAGE</option>
                        <option>AI_ANIMATION</option>
                        <option>USER_ASSET</option>
                      </select>
                    </label>
                    <label className="md:col-span-2">
                      <span className="label">On-screen text</span>
                      <input className="input" value={s.onScreenText ?? ''} onChange={(e) => setScene(i, { onScreenText: e.target.value })} />
                    </label>
                    <label className="md:col-span-2">
                      <span className="label">Visual prompt</span>
                      <input className="input" value={s.visualPrompt ?? ''} onChange={(e) => setScene(i, { visualPrompt: e.target.value })} />
                    </label>
                    <label className="md:col-span-2">
                      <span className="label">Motion prompt</span>
                      <input className="input" value={s.motionPrompt ?? ''} onChange={(e) => setScene(i, { motionPrompt: e.target.value })} />
                    </label>
                  </div>
                  {cmp && (
                    <p className="mt-2 rounded bg-slate-50 p-2 text-xs text-muted">
                      v{cmp.version}: {before ? (before.narration === s.narration ? 'unchanged' : before.narration) : 'scene did not exist'}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          <div className="sticky bottom-4 flex flex-wrap items-center justify-end gap-3 rounded-xl border border-line bg-white/90 p-3 backdrop-blur">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted">Template</span>
              <select
                className="input w-auto py-1.5"
                aria-label="Render template"
                value={render.template}
                onChange={(e) => setRender({ ...render, template: e.target.value as TemplateId })}
              >
                {TEMPLATE_IDS.map((t) => (
                  <option key={t} value={t}>
                    {TEMPLATE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={render.captions} onChange={(e) => setRender({ ...render, captions: e.target.checked })} />
              Burn in captions
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={render.titleCard} onChange={(e) => setRender({ ...render, titleCard: e.target.checked })} />
              Title strip
            </label>
            <span className="mx-1 hidden h-6 w-px bg-line sm:block" aria-hidden />
            <Button variant="secondary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
              Save as new version
            </Button>
            <Button disabled={!!dirty} loading={video.isPending} onClick={() => video.mutate()}>
              Render video from v{sel?.version}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
