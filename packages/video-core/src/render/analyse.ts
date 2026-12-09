import { ffmpeg, probe, type RunOptions } from './ffmpeg.js';

/** How quickly a video cuts, from its average shot length. */
export type Pace = 'FAST' | 'MEDIUM' | 'SLOW';

/**
 * What a reference video's editing looks like: its length, frame and where it cuts. Only these
 * measurements are kept; the reference's pictures and sound are never stored or reused.
 */
export interface VideoRhythm {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  /** Frame shape, e.g. "16:9", "9:16", "1:1", "4:5", or "W:H" when it is none of those. */
  aspect: string;
  /** Seconds at which a new shot starts (not counting 0). */
  cuts: number[];
  /** Length of each shot in order; they add up to the analysed length. */
  shotLengths: number[];
  avgShotSec: number;
  medianShotSec: number;
  pace: Pace;
  /** Seconds that were analysed; long references are measured over their opening only. */
  analysedSec: number;
}

/** Scene-change score above which a frame starts a new shot (FFmpeg's `scene` value, 0–1). */
export const SCENE_THRESHOLD = 0.3;
/** Only the opening of a long reference is measured. */
export const ANALYSE_MAX_SEC = 180;
/** Cuts closer together than this are one cut (flashes, fades). */
export const MIN_SHOT_SEC = 0.4;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The cut times FFmpeg printed with `metadata=mode=print`. */
export function parseSceneCuts(out: string): number[] {
  const cuts: number[] = [];
  for (const m of out.matchAll(/pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const t = Number(m[1]);
    if (Number.isFinite(t)) cuts.push(t);
  }
  return cuts.sort((a, b) => a - b);
}

/** Shot lengths from cut times, merging cuts that are too close together or to either end. */
export function shotsFromCuts(cuts: number[], durationSec: number, minShot = MIN_SHOT_SEC) {
  const kept: number[] = [];
  let last = 0;
  for (const c of cuts) {
    if (c - last < minShot || durationSec - c < minShot) continue;
    kept.push(r2(c));
    last = c;
  }
  const edges = [0, ...kept, durationSec];
  const shotLengths = edges.slice(1).map((e, i) => r2(e - (edges[i] ?? 0)));
  return { cuts: kept, shotLengths };
}

const KNOWN_ASPECTS: [string, number][] = [
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['1:1', 1],
  ['4:5', 4 / 5],
  ['4:3', 4 / 3],
];

export function aspectLabel(width: number, height: number): string {
  if (!width || !height) return 'unknown';
  const ratio = width / height;
  const known = KNOWN_ASPECTS.find(([, r]) => Math.abs(r - ratio) / r < 0.03);
  if (known) return known[0];
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(width, height);
  return `${String(width / g)}:${String(height / g)}`;
}

export function paceOf(avgShotSec: number): Pace {
  if (avgShotSec < 2.5) return 'FAST';
  if (avgShotSec <= 5) return 'MEDIUM';
  return 'SLOW';
}

export function summariseRhythm(input: {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  cuts: number[];
}): VideoRhythm {
  const analysedSec = r2(Math.min(input.durationSec, ANALYSE_MAX_SEC));
  const { cuts, shotLengths } = shotsFromCuts(input.cuts, analysedSec);
  const sorted = [...shotLengths].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianShotSec =
    sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  const avgShotSec = analysedSec / shotLengths.length;
  return {
    durationSec: r2(input.durationSec),
    width: input.width,
    height: input.height,
    fps: r2(input.fps),
    aspect: aspectLabel(input.width, input.height),
    cuts,
    shotLengths,
    avgShotSec: r2(avgShotSec),
    medianShotSec: r2(medianShotSec),
    pace: paceOf(avgShotSec),
    analysedSec,
  };
}

const parseRate = (rate: string | undefined) => {
  const [n, d] = (rate ?? '').split('/').map(Number);
  return n && d ? n / d : 0;
};

/** Measures a video file's length, frame and cuts with FFprobe and FFmpeg's scene detection. */
export async function analyseVideo(file: string, opts: RunOptions = {}): Promise<VideoRhythm> {
  const info = await probe(file, opts);
  const video = info.streams.find((s) => s.codec_type === 'video');
  if (!video?.width || !video.height) throw new Error('The file has no video picture');
  const durationSec = Number(info.format.duration || video.duration || 0);
  if (!(durationSec > 0)) throw new Error('The video has no length');
  // Small frames are enough to see a cut, and much faster to compare.
  const out = await ffmpeg(
    [
      '-t',
      String(ANALYSE_MAX_SEC),
      '-i',
      file,
      '-an',
      '-vf',
      `scale=160:-2,select='gt(scene\\,${String(SCENE_THRESHOLD)})',metadata=mode=print:file=-`,
      '-f',
      'null',
      '-',
    ],
    opts,
  );
  return summariseRhythm({
    durationSec,
    width: video.width,
    height: video.height,
    fps: parseRate(video.avg_frame_rate),
    cuts: parseSceneCuts(out),
  });
}
