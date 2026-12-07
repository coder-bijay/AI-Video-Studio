/**
 * Auto thumbnail: a 1280×720 JPEG (YouTube's recommended size, well under its 2 MB limit) built from
 * the rendered video. A blurred, zoomed copy of the frame fills the background, the sharp vertical
 * frame sits on the right, and the hook text is drawn large on the left with a yellow accent bar.
 * Free (FFmpeg only); text in scripts drawtext cannot shape (Devanagari, Arabic…) is left off.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { escapeDrawtext, fitText, fontFor, needsShaping, stripEmoji } from './index';

const run = promisify(execFile);

export const THUMBNAIL = { width: 1280, height: 720 } as const;

/** Where to grab the frame: a third of the way in, past the title card, never past the end. */
export function thumbnailTime(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.round(Math.min(durationSec * 0.33, Math.max(0, durationSec - 0.5)) * 100) / 100;
}

/** FFmpeg arguments; exported for tests. */
export function thumbnailArgs(video: string, out: string, text: string, opts: { atSec: number; fontFile?: string }): string[] {
  const { width: W, height: H } = THUMBNAIL;
  const clean = stripEmoji(text).replace(/\s+/g, ' ').trim().slice(0, 80);
  let v =
    `[0:v]split=2[a][b];` +
    `[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:2,eq=brightness=-0.18[bg];` +
    `[b]scale=-2:${H}[fg];` +
    `[bg][fg]overlay=x=W-w-48:y=0`;
  if (clean && !needsShaping(clean)) {
    const maxWidth = 690;
    const { lines, fontSize } = fitText(clean.toUpperCase(), 96, maxWidth, 3);
    const lineH = Math.round(fontSize * 1.18);
    const top = Math.round((H - lineH * lines.length) / 2);
    v += `,drawbox=x=56:y=${top - 34}:w=140:h=14:color=0xFACC15@1:t=fill`;
    for (const [i, line] of lines.entries()) {
      v += `,drawtext=${fontFor(line, opts.fontFile)}expansion=none:text='${escapeDrawtext(line)}':fontcolor=white:fontsize=${fontSize}:borderw=7:bordercolor=black@0.85:x=56:y=${top + i * lineH}`;
    }
  }
  return ['-y', '-ss', String(opts.atSec), '-i', video, '-frames:v', '1', '-filter_complex', `${v}[out]`, '-map', '[out]', '-q:v', '3', out];
}

export async function makeThumbnail(video: string, out: string, text: string, opts: { atSec: number; ffmpeg?: string; fontFile?: string }) {
  await run(opts.ffmpeg ?? 'ffmpeg', thumbnailArgs(video, out, text, opts), { maxBuffer: 8 * 1024 * 1024 });
  return out;
}

/** A picture cropped/scaled to exactly width×height (the first frame an AI clip starts from). */
export function fitFrameArgs(input: string, out: string, width: number, height: number): string[] {
  return [
    '-y',
    '-v',
    'error',
    '-i',
    input,
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
    '-frames:v',
    '1',
    out,
  ];
}

/** One still from a clip (to check what an AI clip shows, like a picture). */
export function frameArgs(video: string, out: string, atSec: number): string[] {
  return ['-y', '-v', 'error', '-ss', String(Math.max(0, atSec)), '-i', video, '-frames:v', '1', '-vf', 'scale=768:-2', out];
}

export async function fitFrame(input: string, out: string, width: number, height: number, ffmpeg = 'ffmpeg') {
  await run(ffmpeg, fitFrameArgs(input, out, width, height), { maxBuffer: 8 * 1024 * 1024 });
  return out;
}

export async function extractFrame(video: string, out: string, atSec: number, ffmpeg = 'ffmpeg') {
  await run(ffmpeg, frameArgs(video, out, atSec), { maxBuffer: 8 * 1024 * 1024 });
  return out;
}
