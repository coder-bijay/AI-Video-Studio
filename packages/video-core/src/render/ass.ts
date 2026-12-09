import type { Cue } from '../media/subtitles.js';

export interface TextOverlay {
  start: number;
  end: number;
  text: string;
}

export interface AssInput {
  width: number;
  height: number;
  title: { text: string; start: number; end: number } | null;
  overlays: TextOverlay[];
  captions: Cue[];
  /** Font family; fontconfig falls back per glyph (e.g. Devanagari). */
  font?: string;
  /** A short text watermark in a bottom corner, for the whole video. */
  watermark?: { text: string; position: 'BOTTOM_LEFT' | 'BOTTOM_RIGHT'; end: number } | null;
}

/** Watermarks sit in the corner below the captions: 4 % in from the side and the bottom. */
export const WATERMARK_MARGIN = 0.04;

/**
 * Safe areas for vertical video: platform buttons and captions sit at the bottom and right, so
 * burned-in text keeps 8% side margins, starts 10% from the top and keeps captions 20% above the bottom.
 */
export const SAFE_AREA = { side: 0.08, top: 0.1, captionBottom: 0.2 } as const;

const stamp = (sec: number) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${String(h)}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

/** Text is data, not markup: drop override braces and backslashes, keep line breaks. */
export const assText = (s: string) =>
  s
    .replace(/[{}\\]/g, '')
    .replace(/\r?\n/g, '\\N')
    .trim();

/** One ASS script for the title card, on-screen text and captions (shaped by libass/HarfBuzz). */
export function buildAss(i: AssInput): {
  ass: string;
  margins: { side: number; top: number; bottom: number };
} {
  const font = i.font ?? 'Noto Sans';
  const side = Math.round(i.width * SAFE_AREA.side);
  const top = Math.round(i.height * SAFE_AREA.top);
  const bottom = Math.round(i.height * SAFE_AREA.captionBottom);
  const size = (f: number) => Math.round(i.height * f);
  const style = (
    name: string,
    fontSize: number,
    bold: number,
    align: number,
    marginV: number,
    back: string,
    border: number,
  ) =>
    `Style: ${name},${font},${String(fontSize)},&H00FFFFFF,&H00FFFFFF,&H00101010,${back},${String(bold)},0,0,0,100,100,0,0,${String(border)},${border === 3 ? '0' : '3'},0,${String(align)},${String(side)},${String(side)},${String(marginV)},1`;
  const events = [
    ...(i.title && i.title.text
      ? [
          `Dialogue: 2,${stamp(i.title.start)},${stamp(i.title.end)},Title,,0,0,0,,{\\fad(200,300)}${assText(i.title.text)}`,
        ]
      : []),
    ...i.overlays
      .filter((o) => o.text.trim() && o.end > o.start)
      .map(
        (o) =>
          `Dialogue: 1,${stamp(o.start)},${stamp(o.end)},OnScreen,,0,0,0,,{\\fad(150,150)}${assText(o.text)}`,
      ),
    ...i.captions.map(
      (c) => `Dialogue: 0,${stamp(c.start)},${stamp(c.end)},Caption,,0,0,0,,${assText(c.text)}`,
    ),
    ...(i.watermark && assText(i.watermark.text)
      ? [
          `Dialogue: 3,${stamp(0)},${stamp(i.watermark.end)},${i.watermark.position === 'BOTTOM_LEFT' ? 'MarkLeft' : 'MarkRight'},,0,0,0,,${assText(i.watermark.text).replace(/\\N/g, ' ')}`,
        ]
      : []),
  ];
  const markSide = Math.round(i.width * WATERMARK_MARGIN);
  const markBottom = Math.round(i.height * WATERMARK_MARGIN);
  // 70 % opaque white with a soft outline, small enough not to compete with captions.
  const mark = (name: string, align: number) =>
    `Style: ${name},${font},${String(size(0.024))},&H4DFFFFFF,&H4DFFFFFF,&H80101010,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,${String(align)},${String(markSide)},${String(markSide)},${String(markBottom)},1`;
  const ass = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${String(i.width)}`,
    `PlayResY: ${String(i.height)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Title', size(0.055), -1, 5, 0, '&H64000000', 1),
    style('OnScreen', size(0.034), -1, 8, top, '&H96000000', 1),
    style('Caption', size(0.036), -1, 2, bottom, '&H00000000', 1),
    mark('MarkLeft', 1),
    mark('MarkRight', 3),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
  return { ass, margins: { side, top, bottom } };
}
