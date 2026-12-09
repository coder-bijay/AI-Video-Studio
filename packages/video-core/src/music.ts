import { DEFAULT_MUSIC_VOLUME, type MusicMood } from '@avs/shared-types';

/**
 * Background music nobody can claim: a soft track made for each video with FFmpeg (a chord pad and,
 * for lighter moods, a gentle arpeggio), or the owner's own audio file. It plays under the whole
 * video and is lowered automatically while the narration speaks (sidechain ducking).
 */

interface MoodSound {
  /** Seconds per chord. */
  bar: number;
  /** Chords as three frequencies (Hz) each. */
  chords: [number, number, number][];
  /** Seconds per arpeggio note; 0 = pad only. */
  arp: number;
  /** Low-pass cut-off (Hz): lower is darker and softer. */
  tone: number;
  /** Add the chord's root an octave down (fuller, for epic moods). */
  bass: boolean;
}

const C: [number, number, number] = [130.81, 164.81, 196.0];
const G: [number, number, number] = [98.0, 123.47, 146.83];
const Am: [number, number, number] = [110.0, 130.81, 164.81];
const F: [number, number, number] = [87.31, 110.0, 130.81];
const Dm: [number, number, number] = [146.83, 174.61, 220.0];
const E: [number, number, number] = [164.81, 207.65, 246.94];
const Em: [number, number, number] = [164.81, 196.0, 246.94];

export const MOOD_SOUNDS: Record<MusicMood, MoodSound> = {
  calm: { bar: 4, chords: [C, Am, F, G], arp: 0, tone: 1400, bass: false },
  cheerful: { bar: 2, chords: [C, G, Am, F], arp: 0.25, tone: 3200, bass: false },
  gentle: { bar: 4, chords: [Am, F, C, G], arp: 0.5, tone: 1800, bass: false },
  upbeat: { bar: 1.5, chords: [C, G, Am, F], arp: 0.1875, tone: 4000, bass: true },
  mysterious: { bar: 4, chords: [Am, Dm, Em, E], arp: 0.75, tone: 1100, bass: false },
  epic: { bar: 3, chords: [Am, F, C, G], arp: 0, tone: 2400, bass: true },
};

/** `if(eq(i,0),a,if(eq(i,1),b,…))`: the value for the current chord. */
function pick(index: string, values: readonly number[]): string {
  let e = values[values.length - 1]!.toFixed(2);
  for (let i = values.length - 2; i >= 0; i--) e = `if(eq(${index},${i}),${values[i]!.toFixed(2)},${e})`;
  return e;
}

/** The aevalsrc expression for a mood (mono, roughly -1..1). */
export function musicExpression(mood: MusicMood): string {
  const m = MOOD_SOUNDS[mood];
  const n = m.chords.length;
  const chord = `mod(floor(t/${m.bar}),${n})`;
  // Fade each chord in and out over 0.3 s so chord changes never click.
  const env = `min(1,mod(t,${m.bar})/0.3)*min(1,(${m.bar}-mod(t,${m.bar}))/0.3)`;
  const voices = [0, 1, 2].map(
    (k) =>
      `sin(2*PI*${pick(
        chord,
        m.chords.map((c) => c[k]),
      )}*t)`,
  );
  const parts = [`0.22*${env}*(${voices.join('+')})`];
  if (m.bass)
    parts.push(
      `0.25*${env}*sin(PI*${pick(
        chord,
        m.chords.map((c) => c[0]),
      )}*t)`,
    );
  if (m.arp > 0) {
    const note = `mod(floor(t/${m.arp}),3)`;
    // The chord's tones an octave up, one after another, each plucked and dying away.
    const freq = [0, 1, 2]
      .map(
        (k) =>
          `if(eq(${note},${k}),${pick(
            chord,
            m.chords.map((c) => c[k]),
          )},0)`,
      )
      .join('+');
    parts.push(`0.18*exp(-5*mod(t,${m.arp}))*sin(4*PI*(${freq})*t)`);
  }
  return `0.9*(${parts.join('+')})`;
}

/** FFmpeg input arguments for the generated track of `durationSec` seconds. */
export function generatedMusicInput(mood: MusicMood, durationSec: number): string[] {
  return ['-f', 'lavfi', '-i', `aevalsrc='${musicExpression(mood)}':s=44100:d=${Math.ceil(durationSec + 1)}`];
}

export interface MusicInput {
  /** The owner's own audio file (looped to the video's length). */
  path?: string;
  /** Else: a generated track in this mood. */
  mood?: MusicMood;
  volume?: number;
}

/**
 * Mixes music under a finished video: the music loops or is cut to the video's length, fades in and
 * out, and ducks under the narration (sidechain compressor keyed by the voice). Video is copied.
 */
export function musicMixArgs(video: string, out: string, music: MusicInput, durationSec: number): string[] {
  const vol = Math.min(0.5, Math.max(0.02, music.volume ?? DEFAULT_MUSIC_VOLUME));
  const d = Math.max(1, durationSec);
  const fadeOut = Math.min(2.5, d / 4);
  const input = music.path ? ['-stream_loop', '-1', '-i', music.path] : generatedMusicInput(music.mood ?? 'calm', d);
  // A generated track gets a soft room sound and its mood's brightness; an upload plays as it is.
  const colour = music.path ? '' : `lowpass=f=${MOOD_SOUNDS[music.mood ?? 'calm'].tone},aecho=0.8:0.6:70|140:0.25|0.15,`;
  const graph = [
    `[1:a]aformat=sample_rates=44100:channel_layouts=stereo,${colour}atrim=0:${d.toFixed(2)},asetpts=N/SR/TB,` +
      `volume=${vol.toFixed(3)},afade=t=in:d=1.5,afade=t=out:st=${(d - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}[m]`,
    // The narration is mono: copy it to both sides at full level (a plain upmix would lower it 3 dB).
    `[0:a]aresample=44100,pan=stereo|c0=c0|c1=c0,asplit=2[voice][key]`,
    `[m][key]sidechaincompress=threshold=0.02:ratio=8:attack=40:release=600[ducked]`,
    `[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`,
  ].join(';');
  return ['-y', '-i', video, ...input, '-filter_complex', graph, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', out];
}
