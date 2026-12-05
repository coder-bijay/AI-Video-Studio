'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, ErrorBox, Field, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

/** Kept in step with PACE_MIN / PACE_MAX in @avs/ai-core and the API schema. */
const PACE_MIN = 0.7;
const PACE_MAX = 1.2;

interface VoiceOption {
  id: string;
  name: string;
  category: string | null;
  labels: Record<string, string>;
  previewUrl: string | null;
}
interface VoiceCatalogue {
  configured: boolean;
  provider: string | null;
  defaultVoiceId: string;
  voices: VoiceOption[];
}
interface Resolved {
  voiceId: string;
  pace: number;
  pronunciation: Record<string, string>;
  source: 'item' | 'override' | 'project' | 'default';
}
interface VoiceState {
  saved: { voiceId?: string; pace?: number; pronunciation?: Record<string, string> } | null;
  resolved: Resolved;
  inherited?: Resolved;
}
interface Row {
  key: number;
  word: string;
  say: string;
}

const SOURCE_LABEL: Record<Resolved['source'], string> = {
  item: 'this item',
  override: 'a project rule override',
  project: 'the project',
  default: 'the platform default',
};

const paceText = (p: number) => (Math.abs(p - 1) < 0.001 ? 'normal speed' : `${p.toFixed(2)}× speed`);

const toRows = (m: Record<string, string> | undefined): Row[] => Object.entries(m ?? {}).map(([word, say], i) => ({ key: i, word, say }));
const fromRows = (rows: Row[]) => Object.fromEntries(rows.filter((r) => r.word.trim() && r.say.trim()).map((r) => [r.word.trim(), r.say.trim()]));

/**
 * Voice selection, pace, pronunciation fixes and a billed "hear it" preview.
 * `scope="project"` edits the project default; `scope="item"` edits a per-item override.
 */
export function VoicePicker({ scope, id, projectId, languages = ['en'] }: { scope: 'project' | 'item'; id: string; projectId: string; languages?: string[] }) {
  const qc = useQueryClient();
  const toast = useUI((s) => s.toast);
  const path = scope === 'project' ? `/projects/${id}/voice` : `/content-items/${id}/voice`;

  const catalogue = useQuery({ queryKey: ['voices'], queryFn: () => api.get<VoiceCatalogue>('/voices'), staleTime: 10 * 60_000 });
  const state = useQuery({ queryKey: ['voice', scope, id], queryFn: () => api.get<VoiceState>(path) });

  const [inherit, setInherit] = useState(true);
  const [voiceId, setVoiceId] = useState('');
  const [pace, setPace] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [language, setLanguage] = useState(languages[0] ?? 'en');
  const [sampleText, setSampleText] = useState('');
  const [audio, setAudio] = useState<{ src: string; spokenText: string } | null>(null);

  // With nothing chosen anywhere, the platform default is an ElevenLabs id; another provider
  // (macOS voices) speaks its own default instead, so show that one.
  const providerDefault = catalogue.data?.defaultVoiceId;
  const shownVoice = (r: Resolved) => (r.source === 'default' && providerDefault ? providerDefault : r.voiceId);
  // Load the saved values once; afterwards the form is the source of truth until saved.
  useEffect(() => {
    if (!state.data) return;
    const { saved, resolved } = state.data;
    setInherit(scope === 'item' && !saved);
    setVoiceId(saved?.voiceId ?? (resolved.source === 'default' && providerDefault ? providerDefault : resolved.voiceId));
    setPace(saved?.pace ?? resolved.pace);
    setRows(toRows(scope === 'item' ? saved?.pronunciation : resolved.pronunciation));
  }, [state.data, scope, providerDefault]);

  const voices = catalogue.data?.voices ?? [];
  const selected = useMemo(() => voices.find((v) => v.id === voiceId), [voices, voiceId]);
  const pronunciation = fromRows(rows);
  const effective: Resolved | undefined = scope === 'item' && inherit ? state.data?.inherited : undefined;

  const save = useMutation({
    mutationFn: () => api.put<VoiceState>(path, scope === 'item' && inherit ? null : { voiceId, pace, pronunciation }),
    onSuccess: (data) => {
      qc.setQueryData(['voice', scope, id], data);
      toast('success', scope === 'item' && inherit ? 'This item now uses the project voice' : 'Voice saved. It applies to the next render.');
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const preview = useMutation({
    mutationFn: () => {
      const v = effective ?? { voiceId, pace, pronunciation };
      return api.post<{ audio: string; spokenText: string }>('/voices/preview', {
        voiceId: v.voiceId,
        pace: v.pace,
        pronunciation: scope === 'item' && !inherit ? { ...state.data?.inherited?.pronunciation, ...pronunciation } : v.pronunciation,
        language,
        projectId,
        ...(sampleText.trim() ? { text: sampleText.trim() } : {}),
      });
    },
    onSuccess: (r) => setAudio({ src: r.audio, spokenText: r.spokenText }),
    onError: (e) => toast('error', errorText(e)),
  });

  if (state.isLoading || catalogue.isLoading)
    return (
      <Card title="Voice">
        <Loading />
      </Card>
    );
  if (state.error)
    return (
      <Card title="Voice">
        <ErrorBox error={state.error} />
      </Card>
    );
  const configured = catalogue.data?.configured ?? false;
  const voiceName = (vid: string) => voices.find((v) => v.id === vid)?.name ?? (vid === catalogue.data?.defaultVoiceId ? 'Default narrator' : 'Custom voice');
  const resolved = state.data!.resolved;
  const editing = !(scope === 'item' && inherit);

  return (
    <Card
      title="Voice"
      actions={
        <span className="text-xs text-muted">
          Now: <span className="font-medium text-ink">{voiceName(shownVoice(resolved))}</span> · {paceText(resolved.pace)} · from {SOURCE_LABEL[resolved.source]}
        </span>
      }
    >
      <div className="space-y-4">
        {!configured && (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Voice-over is off for now</p>
            <p className="mt-1 text-amber-800">
              Videos still render, just without a spoken voice (captions still show). To turn on the ElevenLabs narrator, add your key as{' '}
              <code className="rounded bg-white/70 px-1">ELEVENLABS_API_KEY</code> in <code className="rounded bg-white/70 px-1">.env</code> and restart the app. On a Mac, <code className="rounded bg-white/70 px-1">VOICE_PROVIDER=macos</code> uses the free built-in voices instead (including a child voice, Junior).
            </p>
          </div>
        )}
        {catalogue.error && <ErrorBox error={catalogue.error} />}

        {scope === 'item' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={inherit} onChange={(e) => setInherit(e.target.checked)} />
            Use the project voice
            {state.data?.inherited && (
              <span className="text-xs text-muted">
                ({voiceName(state.data.inherited.voiceId)}, {paceText(state.data.inherited.pace)})
              </span>
            )}
          </label>
        )}

        {editing && (
          <>
            <Field label="Voice">
              {configured && voices.length > 0 ? (
                <select className="input" value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
                  {!selected && <option value={voiceId}>{voiceId} (not in your provider account)</option>}
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {[v.labels.gender, v.labels.accent, v.labels.age].filter(Boolean).length
                        ? ` — ${[v.labels.gender, v.labels.accent, v.labels.age].filter(Boolean).join(', ')}`
                        : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <div>
                  <p className="text-sm text-muted">The list of voices appears once ElevenLabs is connected.</p>
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-muted hover:text-ink">I already know the voice ID</summary>
                    <input className="input mt-2 font-mono" aria-label="ElevenLabs voice ID" value={voiceId} onChange={(e) => setVoiceId(e.target.value)} placeholder="ElevenLabs voice ID" />
                  </details>
                </div>
              )}
            </Field>
            {selected && (
              <div className="flex flex-wrap items-center gap-2">
                {Object.entries(selected.labels).map(([k, v]) => (
                  <Badge key={k} tone="gray">{`${k}: ${v}`}</Badge>
                ))}
                {selected.previewUrl && (
                  // Provider-hosted sample: free to play, unlike a custom preview.
                  <audio controls preload="none" src={selected.previewUrl} className="h-8" aria-label={`${selected.name} sample`} />
                )}
              </div>
            )}

            <Field label={`Speed: ${paceText(pace)}`}>
              <input
                type="range"
                className="w-full"
                min={PACE_MIN}
                max={PACE_MAX}
                step={0.05}
                value={pace}
                onChange={(e) => setPace(Number(e.target.value))}
                aria-valuetext={`${pace.toFixed(2)} times normal speed`}
              />
            </Field>

            <details open={rows.length > 0}>
              <summary className="cursor-pointer text-sm font-medium">
                Pronunciation fixes{rows.length ? ` (${rows.length})` : ''}{' '}
                {scope === 'item' && <span className="font-normal text-muted">· added to the project&apos;s list</span>}
              </summary>
              <p className="mb-2 mt-2 text-xs text-muted">Changes what the narrator says, not the subtitles. Whole words only, not case-sensitive.</p>
              {rows.length === 0 && <p className="text-sm text-muted">No fixes yet.</p>}
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li key={r.key} className="flex items-center gap-2">
                    <input
                      className="input"
                      aria-label="Written word"
                      placeholder="Written (e.g. GIF)"
                      value={r.word}
                      maxLength={60}
                      onChange={(e) => setRows(rows.map((x) => (x.key === r.key ? { ...x, word: e.target.value } : x)))}
                    />
                    <span aria-hidden>→</span>
                    <input
                      className="input"
                      aria-label="Say as"
                      placeholder="Say as (e.g. jif)"
                      value={r.say}
                      maxLength={100}
                      onChange={(e) => setRows(rows.map((x) => (x.key === r.key ? { ...x, say: e.target.value } : x)))}
                    />
                    <Button variant="ghost" aria-label={`Remove ${r.word || 'row'}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>
                      ✕
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                variant="secondary"
                className="mt-2"
                disabled={rows.length >= 100}
                onClick={() => setRows([...rows, { key: Math.max(-1, ...rows.map((x) => x.key)) + 1, word: '', say: '' }])}
              >
                Add fix
              </Button>
            </details>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={editing && !voiceId.trim()}>
            Save voice
          </Button>
          <span className="text-xs text-muted">Used for the next video you make. Videos already made keep their voice.</span>
        </div>

        {configured && (
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <p className="label">Hear it</p>
            <div className="flex flex-wrap gap-2">
              {languages.length > 1 && (
                <select className="input w-auto" aria-label="Preview language" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  {languages.map((l) => (
                    <option key={l} value={l}>
                      {l === 'ne' ? 'Nepali' : 'English'}
                    </option>
                  ))}
                </select>
              )}
              <input
                aria-label="Sample text for the preview"
                className="input flex-1"
                placeholder="Optional sample text (up to 300 characters)"
                maxLength={300}
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
              />
              <Button variant="secondary" loading={preview.isPending} onClick={() => preview.mutate()}>
                Preview
              </Button>
            </div>
            <p className="text-xs text-muted">Each custom preview is a billed provider call and counts toward usage.</p>
            {audio && (
              <div className="space-y-1">
                <audio controls autoPlay src={audio.src} className="w-full" aria-label="Voice preview" />
                <p className="text-xs text-muted">Spoken text: “{audio.spokenText}”</p>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
