'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { EXTRA_FORMAT_IDS, EXTRA_FORMATS, LANGUAGES, type ExtraFormatId, type Language } from '@avs/shared-types';
import { musicChoice, MusicPicker, type MusicPick } from '@/components/music-picker';
import { PROMPT_MAX } from '@avs/validation';
import { LanguagePicker } from '@/components/language-picker';
import { MediaTray } from '@/components/media-tray';
import { SetupNotice } from '@/components/setup-notice';
import { Button, Card, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { DURATIONS } from '@/lib/flow';
import { errorText, useUI } from '@/lib/store';

interface Project {
  id: string;
  name: string;
  languages: string[];
}

const EXAMPLES = [
  '5 surprising facts about how cats see at night',
  'Why is the sky blue? Explained for kids aged 6–9',
  'A short bedtime story about a brave little turtle',
  'How volcanoes erupt, in 60 seconds',
  'The history of the Himalayas in under a minute',
];

const FLOW = [
  ['Idea', 'AI reads your topic, audience and risks'],
  ['Fact-check', 'A quick safety check; backing facts with sources is optional'],
  ['Script', 'AI writes hook, scenes, narration and hashtags'],
  ['Voice & media', 'ElevenLabs narration plus your photos and clips'],
  ['Video & review', 'Preview, edit scenes, approve the final cut'],
  ['Export', 'Download the MP4 with caption and hashtags'],
  ['Post', 'Optional: publish to YouTube, Instagram or TikTok'],
] as const;

function CreateVideo() {
  const router = useRouter();
  const search = useSearchParams();
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);

  const projects = useQuery({ queryKey: ['projects-all'], queryFn: () => api.get<{ items: Project[] }>('/projects?take=100') });
  const [projectId, setProjectId] = useState(search.get('project') ?? '');
  const [newProject, setNewProject] = useState('');
  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState<number>(30);
  const [langs, setLangs] = useState<Language[]>(['en']);
  // "Make a video with this" on Photos & clips opens here with ?media=<id>,<id>.
  const [media, setMedia] = useState<string[]>(() =>
    (search.get('media') ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)
      .slice(0, 20),
  );
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mode, setMode] = useState<'MANUAL' | 'AUTO'>('MANUAL');
  const [autoPost, setAutoPost] = useState(true);
  const [safe, setSafe] = useState(false);
  // Optional: back every fact with a web source before the script (slower). Off: the AI writes the facts.
  const [factCheck, setFactCheck] = useState(false);
  // With fact check on: every fact, or only the key figures (much faster for a long script).
  const [keyFactsOnly, setKeyFactsOnly] = useState(false);
  const [music, setMusic] = useState<MusicPick>('auto');
  // Extra frames rendered from every revision, approved with the main vertical file.
  const [extraFormats, setExtraFormats] = useState<ExtraFormatId[]>([]);
  // null = not chosen yet: follow what the text looks like (a long or labelled text is a script or plan to follow).
  const [ownScriptChoice, setOwnScript] = useState<boolean | null>(null);
  const looksLikeScript =
    prompt.length > 600 || /^\s*(?:\*\*|#+\s*)?(?:scene\s*\d|step\s*\d|hook|narration|voice[\s-]?over|vo|visuals?|storyboard|steps|shot\s*\d)\b/im.test(prompt);
  const ownScript = ownScriptChoice ?? looksLikeScript;

  const list = projects.data?.items ?? [];
  useEffect(() => {
    if (!projectId && list[0]) setProjectId(list[0].id);
  }, [list, projectId]);
  const project = list.find((p) => p.id === projectId);
  const projectLang = LANGUAGES.find((l) => l.code === project?.languages[0])?.code ?? 'en';
  useEffect(() => setLangs([projectLang]), [projectId, projectLang]);

  const createProject = useMutation({
    mutationFn: () => api.post<Project>('/projects', { name: newProject.trim() || 'My videos', category: 'OTHER', languages: ['en'] }),
    onSuccess: (p) => {
      setProjectId(p.id);
      setNewProject('');
      void qc.invalidateQueries({ queryKey: ['projects-all'] });
      toast('success', `Project “${p.name}” created`);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const start = useMutation({
    mutationFn: () =>
      api.post<{ item: { id: string }; jobId: string }>(`/projects/${projectId}/content-items`, {
        prompt: prompt.trim(),
        targetDurationSec: seconds,
        languages: langs,
        attachmentAssetIds: media,
        mode,
        factCheck,
        factScope: factCheck && keyFactsOnly ? 'KEY' : 'ALL',
        ownScript,
        music: musicChoice(music),
        extraFormats,
        ...(mode === 'AUTO' ? { autoPost, safetyConfirmed: safe } : {}),
      }),
    onSuccess: (r) => router.push(`/content/${r.item.id}?job=${r.jobId}`),
    onError: (e) => toast('error', errorText(e)),
  });

  if (projects.isLoading) return <Loading />;
  const canStart = !!projectId && prompt.trim().length >= 3 && !mediaBusy && langs.length > 0 && (mode === 'MANUAL' || safe);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">New video</h1>
          <p className="text-sm text-muted">Describe any topic. The studio writes it, voices it and renders it, and you approve the final video.</p>
        </div>
        <SetupNotice />

        <Card>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (canStart) start.mutate();
            }}
          >
            <div>
              <label htmlFor="prompt" className="label">
                What is your video about?
              </label>
              <textarea
                id="prompt"
                className="input min-h-28 text-base"
                placeholder="e.g. 5 surprising facts about how cats see at night — or paste a whole script"
                value={prompt}
                maxLength={PROMPT_MAX}
                aria-describedby="prompt-count"
                onChange={(e) => setPrompt(e.target.value)}
                autoFocus
              />
              <p id="prompt-count" className={`mt-1 text-right text-xs ${prompt.length > PROMPT_MAX * 0.9 ? 'text-amber-700' : 'text-muted'}`}>
                {prompt.length.toLocaleString('en')} / {PROMPT_MAX.toLocaleString('en')} characters
                {prompt.length >= PROMPT_MAX && ' — that is the limit; shorten the text to add more'}
              </p>
              <label className="mt-1 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={ownScript} onChange={(e) => setOwnScript(e.target.checked)} />
                <span>
                  <b>Follow my script or plan exactly</b>. Your words, steps, scene order and picture descriptions are kept as written (labels like Hook, Scene
                  1, Step 1, Narration, Visual, Style, Duration, CTA and Hashtags are understood); anything you leave out — a scene&apos;s words, a picture,
                  hashtags — is filled in by the AI. Off: the AI builds the video from your idea, adding related points, facts, picture ideas and hashtags.
                </span>
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" onClick={() => setPrompt(x)} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs hover:bg-slate-200">
                    {x}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <fieldset>
                <legend className="label">Length</legend>
                <div className="flex flex-wrap gap-1.5">
                  {DURATIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={seconds === d}
                      onClick={() => setSeconds(d)}
                      className={`rounded-full px-3.5 py-1.5 text-sm ${seconds === d ? 'bg-brand text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
                    >
                      {d}s
                    </button>
                  ))}
                </div>
              </fieldset>
              <LanguagePicker label="Language" value={langs} onChange={setLangs} />
            </div>

            <div>
              <label htmlFor="project" className="label">
                Project (channel or series)
              </label>
              {list.length > 0 ? (
                <select id="project" className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {list.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : null}
              <div className="mt-2 flex gap-2">
                <input
                  className="input"
                  aria-label="New project name"
                  placeholder={list.length ? 'Or create a new project…' : 'Name your first project, e.g. My videos'}
                  value={newProject}
                  onChange={(e) => setNewProject(e.target.value)}
                />
                <Button type="button" variant="secondary" loading={createProject.isPending} onClick={() => createProject.mutate()}>
                  Create
                </Button>
              </div>
            </div>

            <div>
              <p className="label">Your photos & videos (optional)</p>
              {projectId ? (
                <MediaTray compact projectId={projectId} value={media} onChange={setMedia} onBusyChange={setMediaBusy} />
              ) : (
                <p className="rounded-lg bg-slate-50 p-3 text-sm text-muted">Create a project first to upload media.</p>
              )}
            </div>

            <fieldset>
              <legend className="label">How do you want to make it?</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['MANUAL', 'Manual', 'You read the script, pick the voice and media at each step.'],
                    ['AUTO', 'Auto', 'Facts, script, voice, photos and video are done for you. You only review and approve.'],
                  ] as const
                ).map(([value, title, desc]) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer gap-3 rounded-lg border p-3 text-sm ${mode === value ? 'border-brand bg-brand-soft' : 'border-line hover:bg-slate-50'}`}
                  >
                    <input type="radio" name="mode" className="mt-0.5" checked={mode === value} onChange={() => setMode(value)} />
                    <span>
                      <span className="block font-medium">{title}</span>
                      <span className="block text-xs text-muted">{desc}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="mt-3">
                <MusicPicker value={music} onChange={setMusic} projectId={project ? projectId : null} allowAuto />
              </div>
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={factCheck} onChange={(e) => setFactCheck(e.target.checked)} />
                <span>
                  <b>Check facts against real sources</b> (optional, slower).{' '}
                  {ownScript
                    ? 'Sentences in your script stating a fact no source backs are taken out, and the final review lists every change. Off: your script is used as written.'
                    : 'Off: the AI writes the facts itself from what it knows (well-known facts only), and you review the finished video.'}
                </span>
              </label>
              {factCheck && (
                <label className="ml-6 mt-2 flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={keyFactsOnly} onChange={(e) => setKeyFactsOnly(e.target.checked)} />
                  <span>
                    <b>Check only the key figures</b> (specifications, prices, dates; at most 8). Much faster for a long script; the rest is used as written.
                  </span>
                </label>
              )}
              <fieldset className="mt-3 text-sm">
                <legend className="font-medium">Also make (same video, approved together)</legend>
                {EXTRA_FORMAT_IDS.map((f) => (
                  <label key={f} className="mt-1 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={extraFormats.includes(f)}
                      onChange={(e) => setExtraFormats(e.target.checked ? [...extraFormats, f] : extraFormats.filter((x) => x !== f))}
                    />
                    <span>{EXTRA_FORMATS[f].label}</span>
                  </label>
                ))}
              </fieldset>
              {mode === 'AUTO' && (
                <div className="mt-3 space-y-2 rounded-lg border border-line p-3 text-sm">
                  <p className="text-xs text-muted">
                    {ownScript
                      ? 'Your script is narrated in your own words. '
                      : factCheck
                        ? 'Only facts that real sources back are used, written in the app’s own words; any other fact is left out, never guessed. '
                        : 'The AI writes the script, facts and steps itself, in its own words. '}
                    Scenes without your own photos get a picture made by AI for that scene (when your OpenAI or Gemini key can make images, and only if a second
                    check confirms it shows the topic; the first scenes can also become short AI clips made from those pictures), else public domain photos (no
                    copyright, no credit needed) or an animated background the app draws. Your own photos go on the scenes their file names describe, and
                    background music is a soft track made for this video (or your own), quieter while the voice speaks. Nothing comes from YouTube, TikTok or
                    Instagram. Auto mode stops at the review step: nothing is posted until you approve it.
                  </p>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={safe} onChange={(e) => setSafe(e.target.checked)} />
                    <span>I confirm this video idea is safe, suits its audience, is original, and I have the rights to any media I add.</span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-0.5" checked={autoPost} onChange={(e) => setAutoPost(e.target.checked)} />
                    <span>
                      After I approve, offer to post it to <b>all my linked social accounts</b> with the title, hashtags and thumbnail filled in. Untick to
                      choose accounts yourself.
                    </span>
                  </label>
                </div>
              )}
            </fieldset>

            <Button type="submit" className="w-full py-3 text-base" disabled={!canStart} loading={start.isPending}>
              {mediaBusy
                ? 'Waiting for uploads…'
                : mode === 'AUTO' && !safe
                  ? 'Confirm the safety check to start'
                  : mode === 'AUTO'
                    ? 'Create video automatically →'
                    : 'Create video →'}
            </Button>
          </form>
        </Card>
      </div>

      <aside>
        <Card title="How it works">
          <ol className="space-y-3">
            {FLOW.map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{i + 1}</span>
                <span>
                  <span className="block text-sm font-medium">{t}</span>
                  <span className="block text-xs text-muted">{d}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-xs text-muted">Every video is saved under “My videos”, where you can edit, regenerate or re-create it later.</p>
        </Card>
      </aside>
    </div>
  );
}

export default function CreatePage() {
  return (
    <Suspense fallback={<Loading />}>
      <CreateVideo />
    </Suspense>
  );
}
