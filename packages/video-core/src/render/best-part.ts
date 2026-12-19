import { ffmpeg, probe, type RunOptions } from './ffmpeg.js';

/** One measured moment of a clip. */
export interface ClipSample {
  t: number;
  /** Average brightness, 0 (black) to 255 (white). */
  luma: number;
  /** FFmpeg's blur score (higher is blurrier), or null when it could not be measured. */
  blur: number | null;
  /** How much the picture changed since the sample before it: 0 is a still picture. */
  move: number;
}

export interface ClipWindow {
  start: number;
  duration: number;
}

/** Samples per second: enough to place a cut, and quick to measure. */
const SAMPLE_FPS = 2;
/** Only this much of a long clip is searched. */
export const BEST_PART_MAX_SEC = 600;
/** A later part must be clearly better than the opening to be used instead. */
const MARGIN = 0.05;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Reads the values FFmpeg's `metadata=mode=print` wrote, one block per frame. */
export function parseClipSamples(out: string): ClipSample[] {
  return out
    .split(/^frame:/m)
    .slice(1)
    .flatMap((block) => {
      const num = (key: string) => {
        const m = new RegExp(`${key}[=:]\\s*(-?[0-9.]+)`).exec(block);
        const n = m ? Number(m[1]) : NaN;
        return Number.isFinite(n) ? n : null;
      };
      const t = num('pts_time');
      const luma = num('signalstats\\.YAVG');
      if (t === null || luma === null) return [];
      return [{ t, luma, blur: num('lavfi\\.blur'), move: num('signalstats\\.YDIF') ?? 0 }];
    });
}

/** How good each moment looks, 0–1: well lit, sharp for this clip, and moving but not shaking. */
function scoreSamples(samples: ClipSample[]): number[] {
  const blurs = samples.flatMap((s) => (s.blur === null ? [] : [s.blur]));
  const lo = Math.min(...blurs);
  const range = Math.max(...blurs) - lo;
  return samples.map((s, i) => {
    const light = clamp01((s.luma - 16) / 34) * clamp01((245 - s.luma) / 35);
    const sharp = s.blur === null || !(range > 0.5) ? 1 : 1 - (s.blur - lo) / range;
    // The first sample has nothing before it to compare with.
    const move = i === 0 ? (samples[1]?.move ?? 0) : s.move;
    const motion = move < 0.2 ? 0.3 : move <= 18 ? 1 : clamp01(1 - (move - 18) / 25);
    return light * (0.5 * sharp + 0.5 * motion);
  });
}

/**
 * Where to start a clip so a scene of `duration` seconds shows its best part. Parts already shown
 * (`used`) are avoided, so a clip that appears twice shows two different moments when it is long
 * enough. Returns 0 when the whole clip is needed or nothing beats the opening.
 */
export function bestStart(
  samples: ClipSample[],
  clipSec: number,
  duration: number,
  used: readonly ClipWindow[] = [],
): number {
  const last = clipSec - duration;
  if (!(last > 0) || samples.length < 2) return 0;
  const scores = scoreSamples(samples);
  const rate = (start: number) => {
    let sum = 0;
    let n = 0;
    samples.forEach((s, i) => {
      if (s.t < start || s.t >= start + duration) return;
      sum += scores[i] ?? 0;
      n++;
    });
    const seen = used.reduce(
      (o, w) =>
        o +
        Math.max(0, Math.min(start + duration, w.start + w.duration) - Math.max(start, w.start)),
      0,
    );
    return (n ? sum / n : 0) - seen / duration;
  };
  let best = 0;
  let top = rate(0) + MARGIN;
  for (let k = 1; k / SAMPLE_FPS <= last; k++) {
    const r = rate(k / SAMPLE_FPS);
    if (r > top + 1e-9) {
      best = k / SAMPLE_FPS;
      top = r;
    }
  }
  return r2(best);
}

/** Measures a clip's light, sharpness and movement with FFmpeg. */
export async function measureClip(
  file: string,
  opts: RunOptions = {},
): Promise<{ clipSec: number; samples: ClipSample[] }> {
  const info = await probe(file, opts);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const clipSec = Number(video?.duration || info.format.duration || 0);
  const out = await ffmpeg(
    [
      '-t',
      String(BEST_PART_MAX_SEC),
      '-i',
      file,
      '-an',
      '-vf',
      `fps=${String(SAMPLE_FPS)},scale=320:-2,format=yuv420p,signalstats,blurdetect,metadata=mode=print:file=-`,
      '-f',
      'null',
      '-',
    ],
    opts,
  );
  return { clipSec, samples: parseClipSamples(out) };
}

export interface ClipUse {
  /** Seconds the scene lasts. */
  duration: number;
  /** Where the person asked the clip to start; null picks the best part. */
  start: number | null;
}

/**
 * Start times for every scene that shows the same clip, in order. Chosen starts are kept (moved
 * back only when the clip would run out), and the automatic ones avoid them.
 */
export function planClipStarts(
  clip: { clipSec: number; samples: ClipSample[] },
  uses: readonly ClipUse[],
): number[] {
  const used: ClipWindow[] = [];
  const fit = (u: ClipUse) => r2(Math.min(u.start ?? 0, Math.max(0, clip.clipSec - u.duration)));
  for (const u of uses) if (u.start !== null) used.push({ start: fit(u), duration: u.duration });
  return uses.map((u) => {
    if (u.start !== null) return fit(u);
    const start = bestStart(clip.samples, clip.clipSec, u.duration, used);
    used.push({ start, duration: u.duration });
    return start;
  });
}
