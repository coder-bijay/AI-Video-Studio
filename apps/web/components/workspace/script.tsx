'use client';
import { languageName, type StructuredScript } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Empty, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { ApiError } from '@avs/api-client';
import { humanize } from '@/lib/labels';
import { errorText, useUI } from '@/lib/store';
import { ScriptChanges } from './script-changes';
import type { ContentItem, Gate, Report, ScriptVersion } from './types';

/** Phase 7 — Script Studio: generate (gated), edit, language variants, versions, claim links. Rendering is the next step. */
export function ScriptPanel({ item, onChange, onNext }: { item: ContentItem; onChange: () => void; onNext?: () => void }) {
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
                {languageName(l)}
              </Button>
            ))}
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant={versions.length ? 'secondary' : 'primary'}
            disabled={!gate.data?.allowed}
            loading={generate.isPending}
            onClick={() => generate.mutate()}
            title={versions.length ? 'Keeps this version; the new one appears in the list' : undefined}
          >
            {item.ownScript
              ? versions.length
                ? '↻ Split my script again'
                : '✂️ Split my script into scenes'
              : versions.length
                ? '↻ Write a new version'
                : '✍️ Write the script'}
          </Button>
          {!gate.data?.allowed && <span className="text-sm text-amber-700">Finish the fact-check step first.</span>}
          {versions.length > 0 && (
            <select className="input w-auto" value={sel?.id} onChange={(e) => setSelId(e.target.value)} aria-label="Version">
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  Version {v.version} ({v.status.toLowerCase()}) · {fmtDate(v.createdAt)}
                </option>
              ))}
            </select>
          )}
          {versions.length > 1 && (
            <select className="input w-auto" value={compareId} onChange={(e) => setCompareId(e.target.value)} aria-label="Compare with">
              <option value="">Compare with another version…</option>
              {versions
                .filter((v) => v.id !== sel?.id)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    Version {v.version}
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
        <Empty title="No script yet">
          {item.ownScript
            ? 'Click “Split my script into scenes”. Your words are kept exactly; each scene is timed to how long its words take to say.'
            : 'Click “Write the script”. The AI writes an opening line, timed scenes with narration and on-screen text, and hashtags.'}
        </Empty>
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
                <span className="label">Opening line (hook)</span>
                <input className="input" value={draft.hook} onChange={(e) => setDraft({ ...draft, hook: e.target.value })} />
              </label>
              <label>
                <span className="label">Closing line (call to action)</span>
                <input className="input" value={draft.cta} onChange={(e) => setDraft({ ...draft, cta: e.target.value })} />
              </label>
              <label className="md:col-span-2">
                <span className="label">Caption & hashtags (you can tune these at Export)</span>
                <input className="input" value={`${draft.metadata.caption} ${draft.metadata.hashtags.join(' ')}`} readOnly />
              </label>
            </div>
          </Card>
          <ScriptChanges changes={draft.changes} />

          <ol className="space-y-3">
            {draft.scenes.map((s, i) => {
              const before = cmp?.content.scenes.find((x) => x.order === s.order);
              const factual = s.claimIds.length > 0;
              return (
                <li key={s.order} className="rounded-xl border border-line bg-white p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold">Scene {s.order}</span>
                    {factual ? (
                      s.claimIds.map((id) => (
                        <span key={id} title={claimText.get(id)}>
                          <Badge tone="green">{`✓ ${claimText.get(id)?.slice(0, 40) ?? id}`}</Badge>
                        </span>
                      ))
                    ) : (
                      <span className="text-muted">no facts to check</span>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-6">
                    <label className="md:col-span-5">
                      <span className="label">Narration (spoken)</span>
                      <textarea className="input min-h-16" value={s.narration} onChange={(e) => setScene(i, { narration: e.target.value })} />
                      {factual && s.narration !== sel?.content.scenes[i]?.narration && (
                        <span className="text-xs text-amber-700">This line states a checked fact. Keep the meaning the same.</span>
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
                    <label className="md:col-span-5">
                      <span className="label">On-screen text</span>
                      <input className="input" value={s.onScreenText ?? ''} onChange={(e) => setScene(i, { onScreenText: e.target.value })} />
                    </label>
                  </div>
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">More options: visual type and AI prompts</summary>
                    <div className="mt-3 grid gap-3 md:grid-cols-6">
                      <label className="md:col-span-2">
                        <span className="label">Visual type</span>
                        <select className="input" value={s.mode} onChange={(e) => setScene(i, { mode: e.target.value as typeof s.mode })}>
                          {(['TEMPLATE_MOTION', 'USER_ASSET', 'AI_IMAGE', 'AI_ANIMATION'] as const).map((m) => (
                            <option key={m} value={m}>
                              {humanize(m)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="md:col-span-2">
                        <span className="label">Picture idea (for AI images)</span>
                        <input className="input" value={s.visualPrompt ?? ''} onChange={(e) => setScene(i, { visualPrompt: e.target.value })} />
                      </label>
                      <label className="md:col-span-2">
                        <span className="label">Movement idea (for AI video)</span>
                        <input className="input" value={s.motionPrompt ?? ''} onChange={(e) => setScene(i, { motionPrompt: e.target.value })} />
                      </label>
                    </div>
                  </details>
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
            {dirty && <span className="mr-auto text-sm text-amber-700">You have unsaved changes</span>}
            <Button variant="secondary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
              Save changes
            </Button>
            {onNext && (
              <Button disabled={!!dirty} onClick={onNext} title={dirty ? 'Save your changes first' : undefined}>
                Next: voice & media →
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
