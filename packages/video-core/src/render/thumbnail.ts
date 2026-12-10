import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assColour, assText } from './ass.js';
import { ffmpeg, type RunOptions } from './ffmpeg.js';

/** Longest side of a thumbnail: YouTube's recommended 1280 px, well under its 2 MB limit as JPEG. */
export const THUMBNAIL_MAX_SIDE = 1280;

/** Thumbnail size for a video frame: the same shape, the long side capped, both sides even. */
export function thumbnailSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, THUMBNAIL_MAX_SIDE / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/**
 * Big, outlined headline in the lower third (where it reads at small sizes and stays clear of a
 * face in the middle). Text is data: braces and backslashes are removed, never interpreted.
 */
export function thumbnailAss(input: {
  width: number;
  height: number;
  text: string;
  font?: string;
  /** `#RRGGBB` for the headline (a brand kit's accent); left out, a warm yellow. */
  color?: string;
  /** A smaller second line under the headline (e.g. "सानो प्यारो बिरालो!"). */
  subtext?: string;
}): string {
  const font = input.font ?? 'Noto Sans';
  const colour = input.color ? assColour(input.color) : '&H0040F0FF';
  const short = Math.min(input.width, input.height);
  // Larger text for wide frames, where the thumbnail is shown smallest.
  const fontSize = Math.round(short * (input.width >= input.height ? 0.13 : 0.085));
  const side = Math.round(input.width * 0.06);
  const marginV = Math.round(input.height * 0.08);
  const outline = Math.max(3, Math.round(fontSize * 0.09));
  const sub = input.subtext ? assText(input.subtext) : '';
  const subSize = Math.round(fontSize * 0.5);
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${String(input.width)}`,
    `PlayResY: ${String(input.height)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Warm yellow (or the brand's accent) on a thick black outline with a soft shadow.
    `Style: Head,${font},${String(fontSize)},${colour},${colour},&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${String(outline)},${String(Math.round(outline / 2))},2,${String(side)},${String(side)},${String(sub ? marginV + Math.round(subSize * 1.3) : marginV)},1`,
    `Style: Sub,${font},${String(subSize)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${String(Math.max(2, Math.round(outline * 0.6)))},${String(Math.round(outline / 3))},2,${String(side)},${String(side)},${String(marginV)},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,0:00:10.00,Head,,0,0,0,,${assText(input.text.toUpperCase())}`,
    ...(sub ? [`Dialogue: 0,0:00:00.00,0:00:10.00,Sub,,0,0,0,,${sub}`] : []),
    '',
  ].join('\n');
}

/**
 * Makes a thumbnail from a still frame: cropped to size, a little more contrast and colour, and the
 * headline on top. Writes `thumb.ass` next to the output and runs in that folder, so no path is
 * ever placed inside the filter string.
 */
export async function renderThumbnail(
  input: {
    /** File name of the still frame inside `dir`. */
    frame: string;
    /** File name to write inside `dir` (JPEG). */
    out: string;
    dir: string;
    width: number;
    height: number;
    text: string;
    font?: string;
    color?: string;
    subtext?: string;
  },
  opts: RunOptions = {},
): Promise<void> {
  const { width, height } = thumbnailSize(input.width, input.height);
  const text = input.text.trim();
  if (text)
    await writeFile(
      join(input.dir, 'thumb.ass'),
      thumbnailAss({
        width,
        height,
        text,
        ...(input.font ? { font: input.font } : {}),
        ...(input.color ? { color: input.color } : {}),
        ...(input.subtext ? { subtext: input.subtext } : {}),
      }),
    );
  const filters = [
    `scale=${String(width)}:${String(height)}:force_original_aspect_ratio=increase`,
    `crop=${String(width)}:${String(height)}`,
    'eq=contrast=1.08:saturation=1.2',
    ...(text ? ['ass=thumb.ass'] : []),
  ];
  await ffmpeg(
    ['-i', input.frame, '-vf', filters.join(','), '-frames:v', '1', '-q:v', '2', input.out],
    { ...opts, cwd: input.dir },
  );
}
