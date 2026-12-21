import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assText } from '../render/ass.js';
import { ffmpeg, type RunOptions } from '../render/ffmpeg.js';
import { encoderThreads } from '../render/join.js';
import type { SongPlan } from './plan.js';

/**
 * Shorts cut from a finished video: a time range, re-encoded as a vertical H.264/AAC MP4 with a
 * short fade at each end and an optional title banner at the top.
 *  - COVER: the source is already vertical (or should be cropped to the middle).
 *  - BLUR_FILL: a wide source is shown whole across the middle over a blurred, zoomed copy of
 *    itself, so nothing (lyrics, faces) is cropped away.
 *  - TITLE_STRIP: a vertical source with text of its own near the top is shown a little smaller,
 *    under a strip that holds the title, so the title never covers that text.
 */
export interface CutShortInput {
  /** File name of the source video inside `dir`. */
  source: string;
  /** File name of the Short to write inside `dir`. */
  out: string;
  dir: string;
  start: number;
  end: number;
  width?: number;
  height?: number;
  fps?: number;
  mode?: 'COVER' | 'BLUR_FILL' | 'TITLE_STRIP';
  title?: string | null;
  font?: string;
}

/** YouTube treats vertical videos up to three minutes as Shorts; we keep them at most 60 s. */
export const SHORT_MAX_SECONDS = 60;

/** Share of the height the picture keeps under a title strip. */
const STRIP_PICTURE = 0.86;

export function shortTitleAss(
  width: number,
  height: number,
  title: string,
  font: string,
  strip = false,
): string {
  // In a strip, two lines of a 60-character title fit above the picture.
  const fs = Math.round(width * (strip ? 0.052 : 0.075));
  const marginV = Math.round(height * (strip ? 0.025 : 0.07));
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${String(width)}`,
    `PlayResY: ${String(height)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // White on a rounded-looking plum box (BorderStyle 3).
    `Style: Banner,${font},${String(fs)},&H00FFFFFF,&H00FFFFFF,&H00502A6B,&H00000000,-1,0,0,0,100,100,0,0,3,${String(Math.round(fs * 0.3))},0,8,${String(Math.round(width * 0.06))},${String(Math.round(width * 0.06))},${String(marginV)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 5,0:00:00.00,9:59:59.00,Banner,,0,0,0,,{\\fad(250,0)}${assText(title)}`,
    '',
  ].join('\n');
}

export async function cutShort(i: CutShortInput, opts: RunOptions = {}): Promise<void> {
  const width = i.width ?? 1080;
  const height = i.height ?? 1920;
  const fps = i.fps ?? 30;
  const duration = Math.min(SHORT_MAX_SECONDS, Math.max(1, i.end - i.start));
  const fade = Math.min(0.4, duration / 6);
  const title = i.title?.trim() ?? '';
  const assFile = `${i.out}.title.ass`;
  if (title)
    await writeFile(
      join(i.dir, assFile),
      shortTitleAss(
        width,
        height,
        title,
        i.font ?? 'Noto Sans Devanagari',
        i.mode === 'TITLE_STRIP',
      ),
    );
  const W = String(width);
  const H = String(height);
  const cover = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  /** The picture whole, over a blurred copy of itself. */
  const over = (picture: string, y: string) =>
    `[0:v]split=2[a][b];[a]${cover},boxblur=24:2,eq=brightness=-0.06:saturation=1.2[bg];[b]${picture}[fg];[bg][fg]overlay=(W-w)/2:${y}`;
  const base =
    i.mode === 'BLUR_FILL'
      ? over(`scale=${W}:-2`, '(H-h)/2')
      : i.mode === 'TITLE_STRIP'
        ? over(`scale=-2:${String(2 * Math.round((height * STRIP_PICTURE) / 2))}`, 'H-h')
        : `[0:v]${cover}`;
  const vf = `${base},setsar=1,fps=${String(fps)}${title ? `,ass=${assFile}` : ''},fade=t=in:d=${fade.toFixed(3)},fade=t=out:st=${(duration - fade).toFixed(3)}:d=${fade.toFixed(3)},format=yuv420p[v]`;
  await ffmpeg(
    [
      '-ss',
      i.start.toFixed(3),
      '-i',
      i.source,
      '-t',
      duration.toFixed(3),
      '-filter_complex',
      `${vf};[0:a]afade=t=in:d=${fade.toFixed(3)},afade=t=out:st=${(duration - fade).toFixed(3)}:d=${fade.toFixed(3)}[a]`,
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libx264',
      ...encoderThreads(),
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      i.out,
    ],
    { ...opts, cwd: i.dir },
  );
}

/** A Short from whole scenes, `from` to `to` (0-based), of a rendered video. */
export function sceneRange(
  scenes: { startSec: number | null; durationSec: number | null }[],
  from: number,
  to: number,
): { start: number; end: number } | null {
  const first = scenes[from];
  const last = scenes[to];
  if (from > to || !first || !last || first.startSec === null || last.startSec === null)
    return null;
  if (last.durationSec === null) return null;
  // Scenes overlap while one blends into the next: stop where the next scene begins to show.
  const next = scenes[to + 1]?.startSec ?? Infinity;
  const end = Math.min(last.startSec + last.durationSec, next);
  return end > first.startSec ? { start: first.startSec, end } : null;
}

/**
 * Where a Short made of whole sections starts and ends. A Short that would run past `maxSeconds`
 * is trimmed at the last line that still fits, so it never stops mid-word.
 */
export function shortRange(
  plan: SongPlan,
  sectionIds: string[],
  maxSeconds = SHORT_MAX_SECONDS,
): { start: number; end: number } {
  const picked = plan.sections.filter((s) => sectionIds.includes(s.id));
  if (picked.length === 0) throw new Error(`No sections named ${sectionIds.join(', ')}`);
  const start = Math.min(...picked.map((s) => s.start));
  let end = Math.max(...picked.map((s) => s.end));
  if (end - start > maxSeconds) {
    const fits = plan.lines.filter(
      (l) => l.start >= start && l.end <= start + maxSeconds && l.end <= end,
    );
    end = fits.length ? Math.max(...fits.map((l) => l.end)) : start + maxSeconds;
  }
  return { start, end };
}
