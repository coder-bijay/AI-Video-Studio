import { writeFile } from 'node:fs/promises';
import { encodeWav } from '../media/wav.js';
import { clap, meow, nurseryBed, SR } from '../song/synth.js';
import { ffmpeg, type RunOptions } from './ffmpeg.js';

/**
 * Original sound, made here from plain waveforms: a music bed per mood and short sound effects.
 * Nothing is sampled or copied, so every render's audio is ours to publish.
 */

export type MusicMood = 'CALM' | 'UPBEAT' | 'PLAYFUL' | 'EPIC' | 'CORPORATE' | 'NURSERY';
export type SoundEffectKind =
  'WHOOSH' | 'POP' | 'CHIME' | 'DING' | 'SPARKLE' | 'DRUM' | 'MEOW' | 'CLAP';
export type ShadeKind = 'NONE' | 'WARM' | 'COOL' | 'VINTAGE' | 'VIGNETTE' | 'BRIGHT' | 'DUSK';

const n = (x: number) => x.toFixed(4);
/** Frequency of a note, in semitones from A4 (440 Hz). */
const hz = (semi: number) => 440 * 2 ** (semi / 12);

// Chords as semitones from A4: root, third, fifth. Four bars, looped.
const Am = [-12, -9, -5];
const F = [-16, -12, -9];
const C = [-9, -5, -2];
const G = [-14, -10, -7];
const Dm = [-19, -16, -12];
const Bb = [-23, -19, -16];
const Cmaj7 = [-9, -5, -2, 2];
const Fmaj7 = [-16, -12, -9, -5];

interface MoodSpec {
  chords: number[][];
  /** Notes struck per beat (1 = on the beat, 2 = on half beats). */
  pulse: number;
  /** How quickly each strike fades, per beat; small values sustain like a pad. */
  decay: number;
  /** Bass an octave under the root, struck on each beat. */
  bass: boolean;
  /** A soft kick on beats 1 and 3. */
  kick: boolean;
  gain: number;
}

const MOODS: Record<Exclude<MusicMood, 'NURSERY'>, MoodSpec> = {
  CALM: { chords: [Am, F, C, G], pulse: 0.25, decay: 1.2, bass: false, kick: false, gain: 0.5 },
  UPBEAT: { chords: [C, G, Am, F], pulse: 1, decay: 4, bass: true, kick: true, gain: 0.45 },
  PLAYFUL: { chords: [F, C, G, C], pulse: 2, decay: 6, bass: true, kick: false, gain: 0.4 },
  EPIC: { chords: [Dm, Bb, F, C], pulse: 0.5, decay: 1.5, bass: true, kick: true, gain: 0.5 },
  CORPORATE: {
    chords: [Cmaj7, Am, Fmaj7, G],
    pulse: 1,
    decay: 2.5,
    bass: true,
    kick: false,
    gain: 0.4,
  },
};

/** Pick one value per bar: `if(eq(c,0),a,if(eq(c,1),b,...))`. */
function perBar(values: number[]): string {
  return values.reduceRight<string>(
    (acc, v, i) => (i === values.length - 1 ? n(v) : `if(eq(c\\,${String(i)})\\,${n(v)}\\,${acc})`),
    '',
  );
}

/**
 * The aevalsrc expression for a music bed: chords that change every bar, struck in time with
 * `bpm`, with a short attack so chord changes never click. Pure, so it can be tested.
 */
export function musicExpression(mood: Exclude<MusicMood, 'NURSERY'>, bpm: number): string {
  const m = MOODS[mood];
  const beat = 60 / Math.min(180, Math.max(60, bpm));
  const step = beat / m.pulse;
  const bar = beat * 4;
  const voices = Math.max(...m.chords.map((c) => c.length));
  const local = `mod(t\\,${n(step)})`;
  const env = `min(1\\,${local}*40)*exp(-${n(m.decay / step)}*${local})`;
  const parts: string[] = [];
  for (let v = 0; v < voices; v++) {
    const f = perBar(m.chords.map((c) => hz(c[v] ?? c[0] ?? 0)));
    parts.push(`sin(2*PI*${f}*t)`);
  }
  let expr = `${n(m.gain / voices)}*${env}*(${parts.join('+')})`;
  if (m.bass) {
    const bLocal = `mod(t\\,${n(beat)})`;
    const bEnv = `min(1\\,${bLocal}*40)*exp(-${n(3 / beat)}*${bLocal})`;
    const bf = perBar(m.chords.map((c) => hz((c[0] ?? 0) - 12)));
    expr += `+0.25*${bEnv}*sin(2*PI*${bf}*t)`;
  }
  if (m.kick) {
    const kLocal = `mod(t\\,${n(beat * 2)})`;
    expr += `+0.35*exp(-18*${kLocal})*sin(2*PI*(45+90*exp(-30*${kLocal}))*${kLocal})`;
  }
  // `c` is the bar number within the four-bar loop.
  return expr.replaceAll('eq(c', `eq(mod(floor(t/${n(bar)})\\,4)`);
}

/** Write a music bed exactly `duration` long, faded in and out. */
export async function synthMusic(
  mood: MusicMood,
  bpm: number,
  duration: number,
  out: string,
  opts: RunOptions = {},
): Promise<void> {
  if (mood === 'NURSERY') {
    // Plucked ukulele, bass and a soft kick, made in code (see song/synth.ts).
    await writeFile(out, encodeWav(nurseryBed(duration, bpm), SR));
    return;
  }
  const fadeOut = Math.min(2, duration / 4);
  await ffmpeg(
    [
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${musicExpression(mood, bpm)}:s=48000:d=${duration.toFixed(3)}`,
      '-af',
      `lowpass=f=6000,afade=t=in:d=${Math.min(1, duration / 4).toFixed(3)},afade=t=out:st=${(duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)},aformat=channel_layouts=stereo`,
      '-ar',
      '48000',
      out,
    ],
    opts,
  );
}

const SFX: Record<
  Exclude<SoundEffectKind, 'MEOW' | 'CLAP'>,
  { expr: string; d: number; filter: string }
> = {
  // Filtered noise that swells and falls away.
  WHOOSH: {
    expr: '0.6*(random(0)*2-1)*sin(PI*t/0.6)',
    d: 0.6,
    filter: 'highpass=f=500,lowpass=f=3500',
  },
  // A quick downward blip.
  POP: { expr: '0.7*exp(-40*t)*sin(2*PI*(220+500*exp(-50*t))*t)', d: 0.15, filter: 'anull' },
  // Two bell partials ringing out.
  CHIME: {
    expr: '0.35*exp(-3*t)*(sin(2*PI*1318.5*t)+0.6*sin(2*PI*1975.5*t)+0.3*sin(2*PI*2637*t))',
    d: 1.4,
    filter: 'anull',
  },
  DING: { expr: '0.5*exp(-5*t)*sin(2*PI*1760*t)', d: 0.9, filter: 'anull' },
  // A rising run of short tones.
  SPARKLE: {
    expr: '0.3*exp(-25*mod(t\\,0.07))*sin(2*PI*(1200+2400*t)*t)*(1-t/0.6)',
    d: 0.6,
    filter: 'anull',
  },
  // A low hit falling in pitch.
  DRUM: { expr: '0.8*exp(-9*t)*sin(2*PI*(50+120*exp(-25*t))*t)', d: 0.45, filter: 'anull' },
};

/** Length of a sound effect, in seconds. */
export const sfxDuration = (kind: SoundEffectKind) =>
  kind === 'MEOW' ? 0.78 : kind === 'CLAP' ? 0.18 : SFX[kind].d;

export async function synthSfx(
  kind: SoundEffectKind,
  out: string,
  opts: RunOptions = {},
): Promise<void> {
  if (kind === 'MEOW' || kind === 'CLAP') {
    // Made in code, never sampled: a gliding "mi-aa-u" or one hand clap.
    let samples = kind === 'MEOW' ? meow(1) : new Float32Array(Math.round(0.18 * SR));
    if (kind === 'CLAP') clap(samples, 0, 0.8, 1);
    samples = stereo(samples);
    await writeFile(out, encodeWav(samples, SR, 2));
    return;
  }
  const s = SFX[kind];
  await ffmpeg(
    [
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${s.expr}:s=48000:d=${String(s.d)}`,
      '-af',
      `${s.filter},aformat=channel_layouts=stereo`,
      '-ar',
      '48000',
      out,
    ],
    opts,
  );
}

/** A colour grade for one scene, or null for none. Applied after the scene is sized. */
export function shadeFilter(shade: ShadeKind | null | undefined): string | null {
  switch (shade) {
    case 'WARM':
      return 'colortemperature=temperature=5000';
    case 'COOL':
      return 'colortemperature=temperature=8500';
    case 'VINTAGE':
      return 'curves=preset=vintage,eq=saturation=0.85';
    case 'VIGNETTE':
      return 'vignette=angle=PI/5';
    case 'BRIGHT':
      return 'eq=brightness=0.04:saturation=1.25:contrast=1.05';
    case 'DUSK':
      return 'colortemperature=temperature=4000,eq=brightness=-0.05:saturation=0.9';
    default:
      return null;
  }
}

/** Mono to interleaved stereo. */
function stereo(mono: Float32Array): Float32Array {
  const out = new Float32Array(mono.length * 2);
  for (let i = 0; i < mono.length; i++) out[2 * i] = out[2 * i + 1] = mono[i] ?? 0;
  return out;
}
