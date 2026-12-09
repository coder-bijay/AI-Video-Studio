'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, Loading } from '@/components/ui';
import { SetupNotice } from '@/components/setup-notice';
import { VoicePicker } from '@/components/voice-picker';
import { DeleteVideoDialog } from '@/components/delete-video';
import { AutoModeBar } from '@/components/workspace/auto-mode';
import { ChatPanel } from '@/components/workspace/chat';
import { ExportPanel, isApproved } from '@/components/workspace/export';
import { ItemMedia } from '@/components/workspace/item-media';
import { AutoThumbnail, PostEverywhereDialog } from '@/components/workspace/post-everywhere';
import { PublishPanel } from '@/components/workspace/publish';
import { RenderCard } from '@/components/workspace/render';
import { ResearchPanel } from '@/components/workspace/research';
import { ScriptPanel } from '@/components/workspace/script';
import type { ContentItem, Gate, Video } from '@/components/workspace/types';
import { VerificationPanel } from '@/components/workspace/verification';
import { ScriptChanges } from '@/components/workspace/script-changes';
import { VideoPanel } from '@/components/workspace/video';
import { api } from '@/lib/api';
import { DURATIONS, stage } from '@/lib/flow';
import { humanize, shortTitle } from '@/lib/labels';
import { errorText, useUI } from '@/lib/store';

const STEPS = [
  { id: 'idea', label: 'Idea', hint: 'AI understands your topic' },
  { id: 'facts', label: 'Fact-check', hint: 'Safety check, sources optional' },
  { id: 'script', label: 'Script', hint: 'AI writes the scenes' },
  { id: 'voice', label: 'Voice & media', hint: 'ElevenLabs voice, your photos' },
  { id: 'video', label: 'Video & review', hint: 'Preview, edit, approve' },
  { id: 'export', label: 'Export', hint: 'Download + hashtags' },
  { id: 'post', label: 'Post', hint: 'YouTube, Instagram, TikTok' },
] as const;
type StepId = (typeof STEPS)[number]['id'];
type StepState = 'done' | 'current' | 'open' | 'locked';

const isStep = (s: string | null): s is StepId => STEPS.some((x) => x.id === s);

function Stepper({ states, active, onPick }: { states: Record<StepId, StepState>; active: StepId; onPick: (s: StepId) => void }) {
  return (
    <nav aria-label="Video steps" className="-mx-1 overflow-x-auto pb-1">
      <ol className="flex min-w-max gap-1 px-1">
        {STEPS.map((s, i) => {
          const st = states[s.id];
          const on = active === s.id;
          return (
            <li key={s.id} className="flex items-center">
              <button
                onClick={() => onPick(s.id)}
                disabled={st === 'locked'}
                aria-current={on ? 'step' : undefined}
                title={st === 'locked' ? 'Finish the earlier steps first' : s.hint}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-brand text-white shadow' : 'hover:bg-white'}`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    st === 'done' ? (on ? 'bg-white text-brand' : 'bg-emerald-500 text-white') : on ? 'bg-white/20' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {st === 'done' ? '✓' : i + 1}
                </span>
                <span>
                  <span className="block text-sm font-medium leading-tight">{s.label}</span>
                  <span className={`block text-[11px] leading-tight ${on ? 'text-white/80' : 'text-muted'}`}>{st === 'done' ? 'Done' : s.hint}</span>
                </span>
                <span className="sr-only">{st === 'done' ? '(done)' : st === 'locked' ? '(locked)' : ''}</span>
              </button>
              {i < STEPS.length - 1 && <span aria-hidden="true" className="mx-0.5 h-px w-3 bg-line" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A clear "what now" banner at the top of each step. */
function NextBar({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-brand-soft px-4 py-3">
      <p className="text-sm text-indigo-900">{children}</p>
      {action}
    </div>
  );
}

function Workspace() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const toast = useUI((s) => s.toast);
  const [rendering, setRendering] = useState<{ videoId: string; jobId: string } | null>(null);
  const [recreateOpen, setRecreateOpen] = useState(false);
  const [postAllOpen, setPostAllOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [recreate, setRecreate] = useState({ prompt: '', targetDurationSec: null as number | null });

  const item = useQuery({ queryKey: ['item', id], queryFn: () => api.get<ContentItem>(`/content-items/${id}`), refetchInterval: 6000 });
  const gate = useQuery({
    queryKey: ['gate', id],
    queryFn: () => api.get<Gate>(`/content-items/${id}/gate`),
    refetchInterval: 8000,
    enabled: !!item.data?.contentType,
  });
  const latestScript = item.data?.scripts[0]?.versions[0] ?? null;
  const videos = useQuery({
    queryKey: ['videos', latestScript?.id],
    queryFn: () => api.get<Video[]>(`/script-versions/${latestScript!.id}/videos`),
    enabled: !!latestScript,
    refetchInterval: 6000,
  });
  const published = useQuery({
    queryKey: ['publish-jobs', videos.data?.[0]?.id],
    queryFn: () => api.get<{ status: string }[]>(`/publish-jobs?videoId=${videos.data![0]!.id}`),
    enabled: !!videos.data?.[0],
    refetchInterval: 15_000,
  });

  const startResearch = useMutation({
    mutationFn: () => api.post<{ jobId: string }>(`/content-items/${id}/research`),
    onSuccess: () => {
      toast('info', 'Reading the facts out of your idea…');
      void item.refetch();
      go('facts');
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const saveLength = useMutation({
    mutationFn: (targetDurationSec: number | null) => api.patch(`/content-items/${id}`, { targetDurationSec }),
    onSuccess: () => {
      toast('success', 'Length saved — the next script uses it');
      void item.refetch();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const doRecreate = useMutation({
    mutationFn: () => api.post<{ item: { id: string }; jobId: string }>(`/content-items/${id}/recreate`, recreate),
    onSuccess: (r) => {
      setRecreateOpen(false);
      router.push(`/content/${r.item.id}?job=${r.jobId}`);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const it = item.data;
  const video = videos.data?.[0] ?? null;
  const approved = isApproved(video);
  const fiction = it?.contentType === 'FICTIONAL';

  const done: Record<StepId, boolean> = {
    idea: !!it?.contentType && it.status !== 'DRAFT',
    facts: !!gate.data?.allowed,
    script: !!latestScript,
    voice: !!video,
    video: approved,
    export: approved,
    post: !!published.data?.some((j) => j.status === 'PUBLISHED'),
  };
  const firstOpen = STEPS.find((s) => s.id !== 'export' && !done[s.id])?.id ?? 'post';
  const states = Object.fromEntries(
    STEPS.map((s, i) => {
      // A step opens once every earlier step is done (export/post both only need the approval).
      const prereq = STEPS.slice(0, i).filter((p) => p.id !== 'export');
      const open = prereq.every((p) => done[p.id]);
      return [s.id, done[s.id] ? 'done' : !open ? 'locked' : s.id === firstOpen ? 'current' : 'open'];
    }),
  ) as Record<StepId, StepState>;

  const urlStep = search.get('step');
  const [step, setStep] = useState<StepId | null>(isStep(urlStep) ? urlStep : null);
  // Auto mode moves on by itself, so the page follows it until the owner picks a step.
  const [picked, setPicked] = useState(isStep(urlStep));
  const following = it?.mode === 'AUTO' && !picked;
  const active: StepId = following ? firstOpen : step && states[step] !== 'locked' ? step : firstOpen;
  const top = useRef<HTMLDivElement>(null);
  const go = (s: StepId) => {
    setStep(s);
    setPicked(true);
    const q = new URLSearchParams(search.toString());
    q.set('step', s);
    q.delete('job');
    router.replace(`/content/${id}?${q}`, { scroll: false });
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // Pin the step once everything it depends on has loaded: later progress (a script finishing,
  // a render completing) should not yank the page to another step — the Next buttons do that.
  const settled = !!it && (!it.contentType || gate.isFetched) && (!latestScript || videos.isFetched);
  useEffect(() => {
    if (settled && !step) setStep(firstOpen);
  }, [settled, step, firstOpen]);
  // Auto mode with auto-post: approving opens the "post everywhere" confirmation right away.
  const wasApproved = useRef<boolean | null>(null);
  useEffect(() => {
    if (!videos.isFetched) return;
    if (wasApproved.current === false && approved && it?.autoPost && !published.data?.length) setPostAllOpen(true);
    wasApproved.current = approved;
  }, [approved, videos.isFetched, it?.autoPost, published.data]);
  // A fresh render jumps straight to review.
  useEffect(() => {
    if (rendering) setStep('video');
  }, [rendering]);

  if (item.isLoading) return <Loading />;
  if (item.error) return <ErrorBox error={item.error} />;
  const refetch = () => {
    void item.refetch();
    void gate.refetch();
    void videos.refetch();
  };
  const st = stage(it!.status);
  const reportId = it!.researchReports[0]?.id ?? null;
  // No source checking: fact check switched off (the default) or a story without research.
  const skipSources = !!it && (!it.factCheck || (fiction && !reportId));
  const reportStatus = it!.researchReports[0]?.status;

  return (
    <div className="space-y-5" ref={top}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/projects/${it!.projectId}`} className="text-sm text-muted hover:underline">
            ← {it!.project.name}
          </Link>
          <h1 className="break-words text-2xl font-semibold">{shortTitle(latestScript?.content.title ?? it!.topic ?? it!.prompt)}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={st.tone}>{st.label}</Badge>
            {it!.contentType && <Badge tone="gray">{it!.contentType}</Badge>}
            <label className="flex items-center gap-1 text-xs text-muted">
              Length
              <select
                className="rounded-md border border-line bg-white px-1.5 py-0.5 text-xs"
                value={it!.targetDurationSec ?? ''}
                disabled={saveLength.isPending}
                onChange={(e) => saveLength.mutate(e.target.value ? Number(e.target.value) : null)}
                aria-label="Video length for the next script"
              >
                <option value="">Project default</option>
                {[...new Set([...DURATIONS, ...(it!.targetDurationSec ? [it!.targetDurationSec] : [])])]
                  .sort((a, b) => a - b)
                  .map((d) => (
                    <option key={d} value={d}>
                      {d}s
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            setRecreate({ prompt: it!.prompt, targetDurationSec: it!.targetDurationSec });
            setRecreateOpen(true);
          }}
        >
          ↻ Re-create
        </Button>
        <Button variant="ghost" className="text-rose-700 hover:bg-rose-50" onClick={() => setDeleteOpen(true)}>
          Delete
        </Button>
      </div>

      <AutoModeBar item={it!} onChange={refetch} />
      <Stepper states={states} active={active} onPick={go} />
      <SetupNotice only={active === 'idea' || active === 'facts' || active === 'script' ? ['text', 'search'] : ['voice', 'storage']} />

      <div className="space-y-5">
        {active === 'idea' && (
          <>
            {!it!.contentType ? (
              <NextBar>The AI is reading your idea: topic, audience, type and risks…</NextBar>
            ) : it!.status === 'DRAFT' ? (
              <NextBar>The AI needs a bit more detail. Answer in the conversation below.</NextBar>
            ) : (
              <NextBar
                action={
                  skipSources || reportId ? (
                    <Button onClick={() => go('facts')}>Next: {skipSources ? 'safety check' : 'fact-check'} →</Button>
                  ) : (
                    <Button loading={startResearch.isPending} onClick={() => startResearch.mutate()}>
                      Next: check the facts →
                    </Button>
                  )
                }
              >
                Got it: a <b>{humanize(it!.contentType ?? '').toLowerCase()}</b> video about “{it!.topic}”.{' '}
                {fiction
                  ? 'Stories don’t need sources, just a quick safety check.'
                  : !it!.factCheck
                    ? 'The AI writes the facts itself (well-known facts only). Next: a quick safety check, then the script.'
                    : 'Next, each fact gets checked against real sources before the script is written.'}
              </NextBar>
            )}
            <ChatPanel item={it!} jobId={search.get('job')} onChange={refetch} />
          </>
        )}

        {active === 'facts' && (
          <>
            {gate.data?.allowed ? (
              <NextBar action={<Button onClick={() => go('script')}>Next: write the script →</Button>}>
                All set. The script will only use the facts you checked.
              </NextBar>
            ) : skipSources ? (
              <NextBar>
                {fiction
                  ? 'Stories skip sources. Just confirm the safety check below to continue.'
                  : 'The AI writes the facts from your idea (well-known facts only, not checked against sources). Confirm the safety check below to continue.'}
              </NextBar>
            ) : !reportId ? (
              <NextBar
                action={
                  <Button loading={startResearch.isPending} onClick={() => startResearch.mutate()}>
                    Start the fact-check
                  </Button>
                }
              >
                Next: list each fact the video would state, then back every one up with a source.
              </NextBar>
            ) : reportStatus === 'PENDING' || reportStatus === 'RUNNING' ? (
              <NextBar>Reading the facts out of your idea and looking for sources. This page updates by itself, usually within a minute.</NextBar>
            ) : reportStatus === 'FAILED' ? (
              <NextBar
                action={
                  <Button loading={startResearch.isPending} onClick={() => startResearch.mutate()}>
                    Try again
                  </Button>
                }
              >
                The fact-check did not finish. Try again; if it keeps failing, see “All sources and history” below for the reason.
              </NextBar>
            ) : (
              <NextBar>
                Three steps: back up each fact (open it and choose what to do), tick the safety review, then <b>Lock facts</b>.
              </NextBar>
            )}
            {skipSources ? <SafetyOnly item={it!} gate={gate.data ?? null} onChange={refetch} story={fiction} /> : null}
            {!fiction && <FactCheckSwitch item={it!} onChange={refetch} />}
            {!skipSources && reportId && (
              <>
                <VerificationPanel item={it!} reportId={reportId} onChange={refetch} onLocked={() => go('script')} onRestart={() => startResearch.mutate()} />
                <details className="rounded-xl border border-line bg-white p-4">
                  <summary className="cursor-pointer text-sm font-medium text-muted">All sources and history (advanced)</summary>
                  <div className="mt-4">
                    <ResearchPanel reportId={reportId} onChange={refetch} />
                  </div>
                </details>
              </>
            )}
          </>
        )}

        {active === 'script' && (
          <>
            <NextBar action={latestScript ? <Button onClick={() => go('voice')}>Next: voice & media →</Button> : undefined}>
              {latestScript
                ? 'Edit any scene, then save as a new version. Generate again for a fresh take.'
                : `Generate the script: hook, scenes, narration, on-screen text and hashtags${it!.targetDurationSec ? `, about ${it!.targetDurationSec}s long` : ''}.`}
            </NextBar>
            <ScriptPanel item={it!} onChange={refetch} onNext={() => go('voice')} />
          </>
        )}

        {active === 'voice' && (
          <>
            <NextBar>Pick the narrator voice, add your own photos or clips, then make the video.</NextBar>
            <div className="grid gap-5 xl:grid-cols-2">
              <div className="space-y-5">
                <VoicePicker scope="item" id={it!.id} projectId={it!.projectId} languages={it!.languages} />
              </div>
              <div className="space-y-5">
                <ItemMedia item={it!} onChange={refetch} />
                <RenderCard
                  item={it!}
                  onStarted={(videoId, jobId) => {
                    setRendering({ videoId, jobId });
                    refetch();
                  }}
                />
              </div>
            </div>
          </>
        )}

        {active === 'video' && (
          <>
            <NextBar
              action={
                approved ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant={it!.autoPost ? 'primary' : 'secondary'} onClick={() => setPostAllOpen(true)}>
                      Post to all linked accounts
                    </Button>
                    <Button variant={it!.autoPost ? 'secondary' : 'primary'} onClick={() => go('export')}>
                      Next: export →
                    </Button>
                  </div>
                ) : undefined
              }
            >
              {approved
                ? `Revision ${video!.revision} is approved. Post it everywhere in one go, export it, or choose accounts in the Post step.`
                : 'Watch the preview. Change scenes in the editor (that renders a new revision), then approve the one you want to use.'}
            </NextBar>
            {video && <AutoThumbnail video={video} />}
            <ScriptChanges changes={latestScript?.content.changes} />
            <VideoPanel
              scriptVersionId={latestScript?.id ?? null}
              projectId={it!.projectId}
              initial={rendering}
              onChange={refetch}
              topic={it!.topic ?? it!.prompt}
            />
          </>
        )}

        {active === 'export' && (
          <>
            <NextBar action={<Button onClick={() => go('post')}>Post to social media →</Button>}>
              Download the MP4 and copy the caption with hashtags, or post it directly (optional).
            </NextBar>
            <ExportPanel video={video} />
          </>
        )}

        {active === 'post' && (
          <>
            <NextBar
              action={
                <Link href="/integrations" className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50">
                  Connect accounts
                </Link>
              }
            >
              Optional: post straight to a connected account. Each platform is tracked separately, and nothing is posted without your confirmation.
            </NextBar>
            {approved && video && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
                  <p className="font-medium">Automatic: post everywhere</p>
                  <p className="mt-1 text-xs text-muted">
                    All linked accounts (or one channel), with the script’s title, caption, hashtags and the auto thumbnail. One confirmation.
                  </p>
                  <Button className="mt-3" onClick={() => setPostAllOpen(true)}>
                    Post to all linked accounts
                  </Button>
                </div>
                <div className="rounded-xl border border-line bg-white p-4 text-sm">
                  <p className="font-medium">Manual: choose accounts and details</p>
                  <p className="mt-1 text-xs text-muted">
                    Pick a channel or single accounts, edit the title, description, hashtags, privacy and thumbnail per post. Use the form below.
                  </p>
                </div>
              </div>
            )}
            <PublishPanel video={video} script={latestScript?.content ?? null} projectId={it!.projectId} />
          </>
        )}
      </div>

      {video && approved && (
        <PostEverywhereDialog
          open={postAllOpen}
          onClose={() => setPostAllOpen(false)}
          video={video}
          title={shortTitle(latestScript?.content.title ?? it!.topic ?? it!.prompt)}
        />
      )}
      <DeleteVideoDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        video={{ id: it!.id, title: shortTitle(latestScript?.content.title ?? it!.topic ?? it!.prompt) }}
        redirectTo="/library"
      />
      <ConfirmDialog
        open={recreateOpen}
        title="Re-create this video"
        confirmLabel="Start new version"
        loading={doRecreate.isPending}
        onClose={() => setRecreateOpen(false)}
        onConfirm={() => {
          if (recreate.prompt.trim().length < 3) return toast('error', 'Describe the video in a few words');
          doRecreate.mutate();
        }}
      >
        <div className="space-y-3 text-ink">
          <p className="text-muted">Starts a new idea with the same voice and photos/videos. It goes through every step again; this one stays as it is.</p>
          <textarea
            aria-label="What should it be about?"
            className="input min-h-20"
            value={recreate.prompt}
            onChange={(e) => setRecreate({ ...recreate, prompt: e.target.value })}
          />
          <div className="flex flex-wrap gap-1.5">
            {DURATIONS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={recreate.targetDurationSec === d}
                onClick={() => setRecreate({ ...recreate, targetDurationSec: d })}
                className={`rounded-full px-3 py-1 text-sm ${recreate.targetDurationSec === d ? 'bg-brand text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
              >
                {d}s
              </button>
            ))}
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}

/** Checking facts against sources is optional (off by default); turning it on brings back the full fact-check. */
function FactCheckSwitch({ item, onChange }: { item: ContentItem; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const set = useMutation({
    mutationFn: (v: { factCheck?: boolean; factScope?: 'ALL' | 'KEY' }) => api.patch(`/content-items/${item.id}`, v),
    onSuccess: onChange,
    onError: (e) => toast('error', errorText(e)),
  });
  return (
    <div className="space-y-2 rounded-xl border border-line bg-white p-4 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={item.factCheck}
          disabled={set.isPending}
          onChange={(e) => set.mutate({ factCheck: e.target.checked })}
        />
        <span>
          <b>Check facts against real sources</b> (optional, slower). Each fact is backed by a web page before the script is written. Off: the AI writes the
          facts itself — you review the finished video before anything is posted.
        </span>
      </label>
      {item.factCheck && (
        <label className="ml-6 flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={item.factScope === 'KEY'}
            disabled={set.isPending}
            onChange={(e) => set.mutate({ factScope: e.target.checked ? 'KEY' : 'ALL' })}
          />
          <span>
            <b>Check only the key figures</b> (specifications, prices, dates; at most 8). Much faster for a long script. Applies to the next research run.
          </span>
        </label>
      )}
    </div>
  );
}

/** No source checking (fact check off, or a story): only the safety review gates the script. */
function SafetyOnly({ item, gate, onChange, story }: { item: ContentItem; gate: Gate | null; onChange: () => void; story: boolean }) {
  const toast = useUI((s) => s.toast);
  const safety = useMutation({
    mutationFn: (v: boolean) => api.patch(`/content-items/${item.id}`, { safetyChecked: v }),
    onSuccess: onChange,
    onError: (e) => toast('error', errorText(e)),
  });
  return (
    <Card title="Safety review" actions={gate && <Badge tone={gate.allowed ? 'green' : 'amber'}>{gate.allowed ? 'OPEN' : 'BLOCKED'}</Badge>}>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={item.safetyChecked} disabled={safety.isPending} onChange={(e) => safety.mutate(e.target.checked)} />
        <span>
          {story
            ? 'I reviewed this story for safety, age-appropriateness for the audience, originality and rights. It does not present invented events as real.'
            : 'I reviewed this idea for safety, age-appropriateness for the audience, originality and rights.'}
        </span>
      </label>
      {gate && !gate.allowed && gate.blockers.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-amber-800">
          {gate.blockers.map((b, i) => (
            <li key={i}>• {b.reason}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function ContentPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Workspace />
    </Suspense>
  );
}
