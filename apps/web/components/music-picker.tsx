'use client';
import { MUSIC_MOODS, type MusicMood } from '@avs/shared-types';
import { useState } from 'react';
import { uploadAsset } from '@/lib/upload';
import { errorText } from '@/lib/store';

/** What the owner picked: auto (from the brief), off, a mood for a track the app makes, or their own file. */
export type MusicPick = 'auto' | 'off' | MusicMood | { assetId: string; name: string };

/** The API's choice for a pick (`undefined` = auto, decided from the brief). */
export function musicChoice(p: MusicPick): { off: true } | { mood: MusicMood } | { assetId: string } | undefined {
  if (p === 'auto') return undefined;
  if (p === 'off') return { off: true };
  if (typeof p === 'string') return { mood: p };
  return { assetId: p.assetId };
}

const MOOD_LABEL: Record<MusicMood, string> = {
  calm: 'Calm',
  cheerful: 'Cheerful',
  gentle: 'Gentle',
  upbeat: 'Upbeat',
  mysterious: 'Mysterious',
  epic: 'Epic',
};
const AUDIO_MIME = ['audio/mpeg', 'audio/wav'];
const MAX_AUDIO_BYTES = 50 * 1024 * 1024;

/**
 * Background music. Tracks the app makes are new for each video, and an upload must be the owner's
 * own: nothing anyone else can claim (docs/media-rights.md).
 */
export function MusicPicker({
  value,
  onChange,
  projectId,
  allowAuto = false,
}: {
  value: MusicPick;
  onChange: (p: MusicPick) => void;
  /** Needed to upload an own track (the file is stored in this project). */
  projectId?: string | null;
  allowAuto?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectValue = typeof value === 'string' ? value : 'own';

  async function upload(f: File | undefined) {
    setError(null);
    if (!f || !projectId) return;
    if (!AUDIO_MIME.includes(f.type)) return setError(`${f.name}: use an MP3 or WAV file`);
    if (f.size > MAX_AUDIO_BYTES) return setError(`${f.name}: the file is larger than 50 MB`);
    setBusy(true);
    try {
      const a = await uploadAsset(projectId, f, { tags: ['music'] });
      onChange({ assetId: a.id, name: f.name });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-sm">
      <label className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Background music</span>
        <select
          className="input w-auto py-1"
          value={selectValue}
          onChange={(e) => {
            const v = e.target.value;
            if (v !== 'own') onChange(v as MusicPick);
          }}
        >
          {allowAuto && <option value="auto">Automatic (from your idea)</option>}
          <option value="off">No music</option>
          {MUSIC_MOODS.map((m) => (
            <option key={m} value={m}>
              {MOOD_LABEL[m]} track made for this video
            </option>
          ))}
          {typeof value !== 'string' && <option value="own">My track: {value.name}</option>}
        </select>
      </label>
      <span className="mt-1 block text-xs text-muted">
        Plays softly and gets quieter while the voice speaks. Tracks are made new for each video, so nobody can claim them.{' '}
        {projectId ? (
          <label className="cursor-pointer text-brand underline">
            {busy ? 'Uploading…' : 'Or use my own track (MP3/WAV, only music you made or own the rights to)'}
            <input type="file" accept={AUDIO_MIME.join(',')} className="sr-only" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
        ) : null}
      </span>
      {error && <span className="mt-1 block text-xs text-rose-700">{error}</span>}
    </div>
  );
}
