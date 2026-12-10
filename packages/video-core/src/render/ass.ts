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
  /**
   * Light up each caption word as it is spoken (karaoke fill from white to the highlight). Word
   * times are shared out by length within each cue, whose own times follow the voice.
   */
  highlightWords?: boolean;
  /** The project's brand kit; left out, the plain white look is used. */
  brand?: {
    /** `#RRGGBB`: the title and end card. */
    accentColor: string;
    captionStyle: 'OUTLINE' | 'BOX' | 'ACCENT';
    /** A closing line over the last seconds, centred like the title. */
    endCard: { text: string; start: number; end: number } | null;
  } | null;
}

/** `#RRGGBB` (and 0–255 transparency) as an ASS colour, which is `&HAABBGGRR`. */
export function assColour(hex: string, alpha = 0): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  const a = Math.max(0, Math.min(255, Math.round(alpha)))
    .toString(16)
    .padStart(2, '0');
  return `&H${a}${m[3] ?? ''}${m[2] ?? ''}${m[1] ?? ''}`.toUpperCase();
}

const WHITE = '&H00FFFFFF';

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

/**
 * A cue as karaoke: each word gets `\\kf` centiseconds in proportion to its length (plus a space),
 * so the fill reaches the last word as the cue ends. Line breaks are kept.
 */
export function karaoke(c: Cue): string {
  const lines = c.text
    .split(/\r?\n/)
    .map((l) => l.split(/\s+/).map(assText).filter(Boolean))
    .filter((l) => l.length);
  const weight = lines.flat().reduce((n, w) => n + Array.from(w).length + 1, 0) || 1;
  const total = Math.max(0, Math.round((c.end - c.start) * 100));
  let used = 0;
  let acc = 0;
  return lines
    .map((words) =>
      words
        .map((w) => {
          acc += Array.from(w).length + 1;
          const cs = Math.round((acc / weight) * total) - used;
          used += cs;
          return `{\\kf${String(cs)}}${w}`;
        })
        .join(' '),
    )
    .join('\\N');
}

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
    primary = WHITE,
  ) =>
    `Style: ${name},${font},${String(fontSize)},${primary},${primary},&H00101010,${back},${String(bold)},0,0,0,100,100,0,0,${String(border)},${border === 3 ? '0' : '3'},0,${String(align)},${String(side)},${String(side)},${String(marginV)},1`;
  const brand = i.brand ?? null;
  const accent = brand ? assColour(brand.accentColor) : WHITE;
  const captionSize = size(0.036);
  // A dark box (BorderStyle 3 draws the box in the outline colour; the outline width pads it).
  const captionStyle =
    brand?.captionStyle === 'BOX'
      ? `Style: Caption,${font},${String(captionSize)},${WHITE},${WHITE},&H50000000,&H00000000,-1,0,0,0,100,100,0,0,3,${String(Math.max(4, Math.round(captionSize * 0.22)))},0,2,${String(side)},${String(side)},${String(bottom)},1`
      : style(
          'Caption',
          captionSize,
          -1,
          2,
          bottom,
          '&H00000000',
          1,
          brand?.captionStyle === 'ACCENT' ? accent : WHITE,
        );
  // Karaoke captions: words wait in white (secondary) and fill with the highlight (primary).
  const highlight = brand ? accent : assColour('#FFD23F');
  const captionLine = i.highlightWords
    ? captionStyle
        .split(',')
        .map((f, n) => (n === 3 ? highlight : n === 4 ? WHITE : f))
        .join(',')
    : captionStyle;
  const endCard = brand?.endCard && assText(brand.endCard.text) ? brand.endCard : null;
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
      (c) =>
        `Dialogue: 0,${stamp(c.start)},${stamp(c.end)},Caption,,0,0,0,,${i.highlightWords ? karaoke(c) : assText(c.text)}`,
    ),
    ...(endCard && endCard.end > endCard.start
      ? [
          `Dialogue: 2,${stamp(endCard.start)},${stamp(endCard.end)},EndCard,,0,0,0,,{\\fad(300,200)}${assText(endCard.text)}`,
        ]
      : []),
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
    style('Title', size(0.055), -1, 5, 0, '&H64000000', 1, accent),
    style('OnScreen', size(0.034), -1, 8, top, '&H96000000', 1),
    captionLine,
    style('EndCard', size(0.06), -1, 5, 0, '&H64000000', 1, accent),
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
