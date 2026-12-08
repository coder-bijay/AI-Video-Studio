import type { Alignment } from './types.js';

export interface SubtitleSegment {
  /** Start of this segment's audio in the final timeline, in seconds. */
  start: number;
  duration: number;
  text: string;
  alignment?: Alignment | null;
}

export interface Cue {
  index: number;
  start: number;
  end: number;
  text: string;
}

export const MAX_LINE = 42;

/**
 * Split text into readable cue texts: at most two lines of 42 characters each, filled greedily
 * and breaking at sentence ends first. A word longer than a line gets a line to itself.
 */
export function chunkText(text: string): string[] {
  const out: string[] = [];
  for (const sentence of text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?।])\s+/)) {
    let lines: string[] = [];
    let cur = '';
    for (const word of sentence.split(' ').filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (next.length <= MAX_LINE || !cur) {
        cur = next;
        continue;
      }
      lines.push(cur);
      cur = word;
      if (lines.length === 2) {
        out.push(lines.join(' '));
        lines = [];
      }
    }
    if (cur) lines.push(cur);
    if (lines.length) out.push(lines.join(' '));
  }
  return out;
}

/** Wrap one cue into at most two balanced lines. */
export function wrapCue(text: string): string {
  if (text.length <= MAX_LINE) return text;
  const words = text.split(' ');
  let best = text;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const diff = Math.abs(a.length - b.length);
    if (a.length <= MAX_LINE && b.length <= MAX_LINE && diff < bestDiff) {
      best = `${a}\n${b}`;
      bestDiff = diff;
    }
  }
  return best;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Timed cues for the whole script. With provider character timings each cue starts and ends on
 * its own words; otherwise time is shared by character count within the segment.
 */
export function buildCues(segments: SubtitleSegment[]): Cue[] {
  const cues: Cue[] = [];
  for (const seg of segments) {
    const chunks = chunkText(seg.text);
    const total = chunks.reduce((n, c) => n + c.length, 0) || 1;
    let offset = 0;
    let charPos = 0;
    const joined = seg.alignment?.characters.join('') ?? '';
    for (const c of chunks) {
      let start = seg.start + (offset / total) * seg.duration;
      let end = seg.start + ((offset + c.length) / total) * seg.duration;
      if (seg.alignment && joined) {
        const from = joined.indexOf(c.split(' ')[0] ?? '', charPos);
        const to = from >= 0 ? from + c.length - 1 : -1;
        const s = seg.alignment.starts[from];
        const e = seg.alignment.ends[Math.min(to, seg.alignment.ends.length - 1)];
        if (from >= 0 && s !== undefined && e !== undefined) {
          start = seg.start + s;
          end = seg.start + e;
          charPos = to + 1;
        }
      }
      offset += c.length;
      cues.push({
        index: cues.length + 1,
        start: round(start),
        end: round(Math.max(end, start + 0.5)),
        text: wrapCue(c),
      });
    }
  }
  // Never overlap: a cue ends no later than the next one starts.
  for (let i = 0; i < cues.length - 1; i++) {
    const cur = cues[i];
    const next = cues[i + 1];
    if (cur && next && cur.end > next.start) cur.end = next.start;
  }
  return cues;
}

const stamp = (sec: number, sep: '.' | ',') => {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(ms % 1000, 3)}`;
};

export const toVtt = (cues: Cue[]) =>
  `WEBVTT\n\n${cues.map((c) => `${String(c.index)}\n${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.text}\n`).join('\n')}`;

export const toSrt = (cues: Cue[]) =>
  cues
    .map((c) => `${String(c.index)}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.text}\n`)
    .join('\n');

const VTT_TIME = /^(\d{2,}):(\d{2}):(\d{2})\.(\d{3}) --> (\d{2,}):(\d{2}):(\d{2})\.(\d{3})/;

/**
 * SubRip from a WebVTT track we wrote (header, then numbered cues). Cue settings after the
 * timestamps and NOTE/STYLE blocks are dropped; cues are renumbered from 1.
 */
export function vttToSrt(vtt: string): string {
  const blocks = vtt.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const out: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => VTT_TIME.test(l));
    if (at < 0) continue;
    const m = VTT_TIME.exec(lines[at] ?? '');
    if (!m) continue;
    const text = lines
      .slice(at + 1)
      .join('\n')
      .trim();
    if (!text) continue;
    out.push(
      `${String(out.length + 1)}\n${m[1] ?? ''}:${m[2] ?? ''}:${m[3] ?? ''},${m[4] ?? ''} --> ${m[5] ?? ''}:${m[6] ?? ''}:${m[7] ?? ''},${m[8] ?? ''}\n${text}\n`,
    );
  }
  return out.join('\n');
}
