import { assColour, assText } from '../render/ass.js';
import type { SongLine, SongPlan } from './plan.js';

/**
 * Sing-along text for a song plan, as one ASS script: the current lyric line with each word
 * filling in colour as it is sung (karaoke \kf), the next line shown faintly underneath, a big
 * pop-up for the children's answers, a countdown in the answer pauses and section headings.
 */

export interface SongAssOptions {
  width: number;
  height: number;
  font?: string;
  /** Colour words fill with as they are sung; a sunny yellow by default. */
  highlight?: string;
  /** Section headings shown at the top for their first seconds, by section id. */
  headings?: Record<string, string | null | undefined>;
  /** Shift every event (for a cut that starts later in the song). */
  offset?: number;
}

const stamp = (sec: number) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${String(h)}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

const DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
export const nepaliDigits = (n: number) =>
  String(n).replace(/[0-9]/g, (d) => DIGITS[Number(d)] ?? d);

/** Karaoke text: a lead-in delay, then each word with its length in centiseconds. */
export function karaokeText(line: SongLine, from: number): string {
  const parts: string[] = [];
  let t = from;
  const cs = (s: number) => Math.max(0, Math.round(s * 100));
  const first = line.words[0];
  if (first && first.start > t) {
    parts.push(`{\\k${String(cs(first.start - t))}}`);
    t = first.start;
  }
  line.words.forEach((w, i) => {
    const next = line.words[i + 1];
    const end = next ? next.start : w.end;
    const joiner = !next || /[-–—]$/.test(w.shown) ? '' : ' ';
    parts.push(`{\\kf${String(cs(end - t))}}${assText(w.shown)}${joiner}`);
    t = end;
  });
  return parts.join('');
}

export function buildSongAss(plan: SongPlan, o: SongAssOptions): string {
  const { width, height } = o;
  const portrait = height > width;
  const font = o.font ?? 'Noto Sans Devanagari';
  const unit = portrait ? width : height;
  const size = (f: number) => Math.round(unit * f);
  const hi = assColour(o.highlight ?? '#FFD23F');
  const white = '&H00FFFFFF';
  const ink = '&H00502A6B'; // deep plum outline: friendly, and readable on any colour
  const side = Math.round(width * 0.06);
  const lyricV = Math.round(height * (portrait ? 0.24 : 0.1));
  const nextV = lyricV - size(portrait ? 0.075 : 0.068);
  const off = o.offset ?? 0;
  const popV = portrait ? Math.round(height * 0.16) : 0;
  const style = (
    name: string,
    fs: number,
    primary: string,
    secondary: string,
    outline: string,
    border: number,
    shadow: number,
    align: number,
    marginV: number,
  ) =>
    `Style: ${name},${font},${String(fs)},${primary},${secondary},${outline},&H64000000,-1,0,0,0,100,100,0,0,1,${String(border)},${String(shadow)},${String(align)},${String(side)},${String(side)},${String(marginV)},1`;
  const lyricSize = size(portrait ? 0.07 : 0.064);
  const styles = [
    // Karaoke: unsung words are white (secondary); sung words fill with the highlight (primary).
    style(
      'Lyric',
      lyricSize,
      hi,
      white,
      ink,
      Math.max(3, Math.round(lyricSize * 0.09)),
      2,
      2,
      lyricV,
    ),
    style(
      'Next',
      Math.round(lyricSize * 0.72),
      '&H55FFFFFF',
      '&H55FFFFFF',
      '&H55502A6B',
      3,
      0,
      2,
      Math.max(8, nextV - lyricSize),
    ),
    style('Speech', Math.round(lyricSize * 0.9), hi, white, '&H006B3A00', 4, 2, 2, lyricV),
    // On vertical video the answer and countdown sit above the character, not on its face.
    style(
      'Answer',
      size(0.13),
      hi,
      hi,
      ink,
      Math.round(size(0.13) * 0.08),
      4,
      portrait ? 8 : 5,
      popV,
    ),
    style(
      'Count',
      size(0.2),
      white,
      white,
      ink,
      Math.round(size(0.2) * 0.07),
      4,
      portrait ? 8 : 5,
      popV,
    ),
    style('Heading', size(0.06), white, white, ink, 5, 3, 8, Math.round(height * 0.06)),
  ];
  const events: string[] = [];
  const ev = (layer: number, start: number, end: number, st: string, text: string) => {
    const a = start - off;
    const b = end - off;
    if (b <= 0) return;
    events.push(`Dialogue: ${String(layer)},${stamp(a)},${stamp(b)},${st},,0,0,0,,${text}`);
  };
  const voiced = plan.lines.filter((l) => l.words.length > 0);
  for (const [i, line] of voiced.entries()) {
    const show = Math.max(0, line.start - 0.05);
    const end = line.end - 0.05;
    if (line.kind === 'RESPONSE') {
      // The answer pops in big in the middle and bounces.
      const text = assText(line.words.map((w) => w.shown).join(' '));
      ev(
        3,
        line.words[0]?.start ?? line.start,
        end,
        'Answer',
        `{\\fscx40\\fscy40\\t(0,180,\\fscx112\\fscy112)\\t(180,320,\\fscx100\\fscy100)\\fad(0,200)}${text}`,
      );
      continue;
    }
    const st = line.kind === 'SUNG' ? 'Lyric' : 'Speech';
    ev(1, show, end, st, `{\\fad(120,120)}${karaokeText(line, show)}`);
    const next = voiced[i + 1];
    if (next && next.kind !== 'RESPONSE' && next.start - line.end < 0.5 && line.kind === 'SUNG')
      ev(0, show, end, 'Next', assText(next.words.map((w) => w.shown).join(' ')));
  }
  // Answer pauses: a question mark, then 3 · 2 · 1 on the beats.
  for (const line of plan.lines.filter((l) => l.kind === 'WAIT')) {
    const beats = line.halves * 2;
    for (let b = 0; b < beats; b++) {
      const left = beats - b;
      const label = left > 3 ? '?' : nepaliDigits(left);
      const t = line.start + b * plan.beat;
      ev(
        4,
        t,
        t + plan.beat * 0.92,
        'Count',
        `{\\fscx60\\fscy60\\t(0,120,\\fscx110\\fscy110)\\t(120,240,\\fscx100\\fscy100)\\fad(0,120)}${label}`,
      );
    }
  }
  for (const s of plan.sections) {
    const h = o.headings?.[s.id];
    if (!h || !assText(h)) continue;
    ev(2, s.start, Math.min(s.end, s.start + 3.2), 'Heading', `{\\fad(250,300)}${assText(h)}`);
  }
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
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
