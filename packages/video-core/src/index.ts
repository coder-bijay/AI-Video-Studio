import { execFile } from 'node:child_process';
import { musicMixArgs, type MusicInput } from './music';
import { promisify } from 'node:util';
import { DEFAULT_OUTPUT, type OutputSettings, type ScriptScene } from '@avs/shared-types';
import { getTemplate, normalizeTransition, type Template } from './templates';

export * from './templates';
export * from './place-media';

const run = promisify(execFile);

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  hasAudio: boolean;
}

export async function probe(file: string, ffprobe = 'ffprobe'): Promise<ProbeResult> {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  const data = JSON.parse(stdout) as {
    format: { duration: string };
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }[];
  };
  const v = data.streams.find((s) => s.codec_type === 'video');
  const [n, d] = (v?.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationSec: Number(data.format.duration),
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    fps: d ? n! / d : 0,
    videoCodec: v?.codec_name ?? '',
    hasAudio: data.streams.some((s) => s.codec_type === 'audio'),
  };
}

export interface ValidationIssue {
  check: string;
  message: string;
}

/** Technical/media validation (spec §7). */
export function validateOutput(p: ProbeResult, expected: OutputSettings = DEFAULT_OUTPUT, toleranceSec = 15): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (p.width !== expected.width || p.height !== expected.height)
    issues.push({ check: 'dimensions', message: `Expected ${expected.width}x${expected.height}, got ${p.width}x${p.height}` });
  if (Math.abs(p.fps - expected.fps) > 0.5) issues.push({ check: 'fps', message: `Expected ${expected.fps} fps, got ${p.fps}` });
  if (p.videoCodec !== expected.videoCodec) issues.push({ check: 'codec', message: `Expected ${expected.videoCodec}, got ${p.videoCodec}` });
  if (!p.hasAudio) issues.push({ check: 'audio', message: 'No audio track' });
  if (Math.abs(p.durationSec - expected.targetDurationSec) > toleranceSec)
    issues.push({ check: 'duration', message: `Duration ${p.durationSec.toFixed(1)}s is outside ±${toleranceSec}s of target` });
  return issues;
}

/**
 * Splits narration into caption chunks of at most `maxChars`, breaking on words. Long
 * single words are kept whole rather than cut.
 */
export function chunkCaption(text: string, maxChars = 42): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > maxChars) {
      chunks.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/**
 * WebVTT from scene timing. Each scene's narration is split into short cues (vertical video
 * fits ~2 short lines), timed in proportion to their length while the words are spoken
 * (`spokenSec`, the recorded narration's length; the whole scene when unknown), so captions
 * keep pace with the voice and never cross a scene boundary.
 */
export function buildVtt(scenes: (Pick<ScriptScene, 'durationSec' | 'narration'> & { spokenSec?: number })[], opts: { maxChars?: number } = {}): string {
  const fmt = (s: number) => {
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3_600_000),
      m = Math.floor((ms % 3_600_000) / 60_000),
      sec = Math.floor((ms % 60_000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  let t = 0;
  let n = 0;
  const cues: string[] = [];
  for (const s of scenes) {
    const parts = chunkCaption(s.narration, opts.maxChars);
    const total = parts.reduce((a, p) => a + p.length, 0) || 1;
    let at = t;
    const speaking = s.spokenSec && s.spokenSec > 0 ? Math.min(s.spokenSec, s.durationSec) : s.durationSec;
    parts.forEach((p, i) => {
      // The last line stays a moment after the voice stops (never past the scene).
      const end = i === parts.length - 1 ? t + Math.min(s.durationSec, speaking + 0.4) : at + (speaking * p.length) / total;
      cues.push(`${++n}\n${fmt(at)} --> ${fmt(end)}\n${p}`);
      at = end;
    });
    t += s.durationSec;
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

/** Camera moves that turn a still photo into a short moving shot (made here, so nothing to claim). */
export const PHOTO_MOTIONS = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'pan-up', 'pan-down'] as const;
export type PhotoMotion = (typeof PHOTO_MOTIONS)[number];

/**
 * The move for a photo scene: from the script's motion hint when it names one ("slow pan left",
 * "zoom out to reveal…"), otherwise taking turns by scene order so consecutive scenes differ.
 */
export function photoMotion(order: number, hint?: string | null): PhotoMotion {
  const h = (hint ?? '').toLowerCase();
  if (/zoom(ing|s)? out|pull(ing)? (back|out)|reveal|widen/.test(h)) return 'zoom-out';
  if (/pan(ning|s)? left|move(s|ing)? left|track(ing|s)? left|right to left/.test(h)) return 'pan-left';
  if (/pan(ning|s)? right|move(s|ing)? right|track(ing|s)? right|left to right/.test(h)) return 'pan-right';
  if (/tilt(ing|s)? up|pan(ning|s)? up|rise|rising|upward/.test(h)) return 'pan-up';
  if (/tilt(ing|s)? down|pan(ning|s)? down|descend|downward/.test(h)) return 'pan-down';
  if (/zoom|push(ing)? in|close[- ]?up|closer/.test(h)) return 'zoom-in';
  return PHOTO_MOTIONS[(Math.max(1, Math.round(order)) - 1) % PHOTO_MOTIONS.length]!;
}

/**
 * zoompan expressions for a move over `frames` frames: eased (slow start and end), a zoom of up to
 * 1.18× or a pan across a 1.15× crop. Works on a 2× upscaled photo so motion stays smooth.
 */
export function motionFilter(m: PhotoMotion, frames: number, o: Pick<OutputSettings, 'width' | 'height' | 'fps'>): string {
  const n = Math.max(1, frames - 1);
  const e = `(min(on/${n},1)*min(on/${n},1)*(3-2*min(on/${n},1)))`;
  const centreX = `iw/2-(iw/zoom/2)`;
  const centreY = `ih/2-(ih/zoom/2)`;
  const [z, x, y] = {
    'zoom-in': [`1+0.18*${e}`, centreX, centreY],
    'zoom-out': [`1.18-0.18*${e}`, centreX, centreY],
    'pan-right': ['1.15', `(iw-iw/zoom)*${e}`, centreY],
    'pan-left': ['1.15', `(iw-iw/zoom)*(1-${e})`, centreY],
    'pan-down': ['1.15', centreX, `(ih-ih/zoom)*${e}`],
    'pan-up': ['1.15', centreX, `(ih-ih/zoom)*(1-${e})`],
  }[m];
  return `zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${o.width}x${o.height}:fps=${o.fps}`;
}

export interface SceneRenderInput {
  order: number;
  durationSec: number;
  onScreenText?: string | null;
  /** Narration audio for the scene; silence is used when absent. */
  audioPath?: string | null;
  /** Still image (AI or uploaded) — turned into a moving shot (see photoMotion). */
  imagePath?: string | null;
  /** The camera move over a still image; default: from the scene's order. */
  motion?: PhotoMotion | null;
  /** Pre-rendered clip (AI image-to-video or user footage). */
  videoPath?: string | null;
  /** Free-text transition into the next scene, from the script ("crossfade", "cut"…). */
  transition?: string | null;
  /** Title strip near the top of the frame for the first seconds of the scene. */
  lowerThird?: { title: string; subtitle?: string | null } | null;
}

/** Per-scene edge fades (seconds), decided by renderScenes from the transitions. */
export interface SceneEdges {
  fadeIn: number;
  fadeOut: number;
}

/**
 * Escape text for FFmpeg drawtext inside a quoted filtergraph value. drawtext always runs with
 * `expansion=none`, so `%` is literal and needs no escaping; `:` is escaped for the option
 * parser; quotes become typographic apostrophes; backslashes (which no parsing level keeps
 * reliably) become slashes; newlines become spaces. Emoji are dropped: the bundled Noto fonts
 * have no emoji glyphs, so they would render as empty boxes.
 */
export function stripEmoji(t: string) {
  return t
    .replace(/\u200D(?=\p{Extended_Pictographic})|(?<=\p{Extended_Pictographic})\u200D/gu, '')
    .replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\uFE0F/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function escapeDrawtext(t: string) {
  return stripEmoji(t)
    .replace(/\\/g, '/')
    .replace(/'/g, '\u2019')
    .replace(/:/g, '\\:')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 80);
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * drawtext has no glyph fallback, and no single Noto font covers every script (Noto Sans has no
 * Devanagari, Arabic or CJK). So each line picks the Noto family for its script through
 * fontconfig (fonts-noto-core + fonts-noto-cjk in the images); Latin, Cyrillic, Greek and
 * Vietnamese use Noto Sans. FONT_FILE, when set, forces one file for everything. Captions are
 * drawn by libass, which shapes text and falls back through fontconfig on its own.
 */
const SCRIPT_FONTS: [RegExp, string][] = [
  [/\p{Script=Devanagari}/u, 'Noto Sans Devanagari'],
  [/\p{Script=Bengali}/u, 'Noto Sans Bengali'],
  [/\p{Script=Gurmukhi}/u, 'Noto Sans Gurmukhi'],
  [/\p{Script=Gujarati}/u, 'Noto Sans Gujarati'],
  [/\p{Script=Oriya}/u, 'Noto Sans Oriya'],
  [/\p{Script=Tamil}/u, 'Noto Sans Tamil'],
  [/\p{Script=Telugu}/u, 'Noto Sans Telugu'],
  [/\p{Script=Kannada}/u, 'Noto Sans Kannada'],
  [/\p{Script=Malayalam}/u, 'Noto Sans Malayalam'],
  [/\p{Script=Thai}/u, 'Noto Sans Thai'],
  [/\p{Script=Lao}/u, 'Noto Sans Lao'],
  [/\p{Script=Myanmar}/u, 'Noto Sans Myanmar'],
  [/\p{Script=Georgian}/u, 'Noto Sans Georgian'],
  [/\p{Script=Armenian}/u, 'Noto Sans Armenian'],
  [/\p{Script=Hebrew}/u, 'Noto Sans Hebrew'],
  [/\p{Script=Arabic}/u, 'Noto Sans Arabic'],
  [/\p{Script=Ethiopic}/u, 'Noto Sans Ethiopic'],
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'Noto Sans CJK JP'],
  [/\p{Script=Hangul}/u, 'Noto Sans CJK KR'],
  [/\p{Script=Han}/u, 'Noto Sans CJK SC'],
];

/** The Noto family that has the glyphs for a line's script. */
export function fontFamily(text: string): string {
  return SCRIPT_FONTS.find(([re]) => re.test(text))?.[1] ?? 'Noto Sans';
}

/** The drawtext font option for a line: the FONT_FILE override, else the Noto family for its script. */
export function fontFor(text: string, fontFile?: string): string {
  return fontFile ? `fontfile='${fontFile}':` : `font='${fontFamily(text)}':`;
}

/** Headlines sit in the upper third: below the title strip, well above the captions and the apps' own buttons. */
export const HEADLINE_TOP = 0.27;
/** A long headline wraps onto up to three lines instead of shrinking below the captions' size. */
export const HEADLINE_LINES = 3;

/**
 * Scripts whose letters change shape or order when joined (Indic vowel signs and conjuncts,
 * Arabic joining, right-to-left). drawtext draws them wrong, so text in these scripts goes
 * through libass with HarfBuzz shaping (`ass=…:shaping=complex`) instead.
 */
const COMPLEX_SCRIPT =
  /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Tibetan}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;

export function needsShaping(text: string): boolean {
  return COMPLEX_SCRIPT.test(text);
}

/** An FFmpeg colour (white, black@0.6, 0x1E3A8A@0.9) as an ASS colour (&HAABBGGRR). */
export function assColor(c: string): string {
  const [name, a] = c.split('@');
  const named: Record<string, string> = { white: 'FFFFFF', black: '000000' };
  const rgb = (named[name!.toLowerCase()] ?? name!.replace(/^(0x|#)/i, '')).padStart(6, '0').slice(-6).toUpperCase();
  const alpha = Math.round((1 - (a === undefined ? 1 : Math.min(1, Math.max(0, Number(a) || 0)))) * 255);
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return `&H${hex(alpha)}${rgb.slice(4, 6)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`;
}

/** Text for an ASS Dialogue line: no override braces, no backslashes, emoji dropped. */
export function escapeAss(t: string): string {
  return stripEmoji(t)
    .replace(/[{}]/g, '')
    .replace(/\\/g, '/')
    .replace(/[\r\n]+/g, ' ');
}

const assTime = (sec: number) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360_000),
    m = Math.floor((cs % 360_000) / 6000),
    s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

const ASS_EM = 1.36;
const ASS_STYLE_FORMAT =
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';
const ASS_EVENT_FORMAT = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';

/**
 * A scene's on-screen text and lower-third text as an ASS script in output pixels, drawn with
 * the same sizes, colours and positions as the drawtext path. Used when the scene has text in a
 * complex script (see needsShaping); the lower-third box itself stays a drawbox.
 */
/** Text and margins are designed for a 1080 px short side: 1 for 1080×1920, 1080×1080 and 1920×1080. */
export const textScale = (o: Pick<OutputSettings, 'width' | 'height'>) => Math.min(o.width, o.height) / 1080;

export function sceneTextAss(s: Pick<SceneRenderInput, 'durationSec' | 'onScreenText' | 'lowerThird'>, o: OutputSettings, template: Template): string {
  const k = textScale(o);
  const px = (n: number) => Math.max(1, Math.round(n * k));
  // libass sizes a font by its full line height, drawtext by its em: Noto's line is ~1.36 em.
  const fs = (n: number) => px(n * ASS_EM);
  const t = template.text;
  const lt = template.lowerThird;
  const events: string[] = [];
  const d = s.durationSec;
  if (s.onScreenText) {
    const { lines, fontSize } = fitText(s.onScreenText, t.fontSize, 1080 * 0.86, HEADLINE_LINES);
    // One event with line breaks: libass lays every line's backing box down before any text,
    // so a box never covers the line above it.
    const y = Math.round(o.height * HEADLINE_TOP) + px(0);
    events.push(
      `Dialogue: 0,${assTime(0)},${assTime(d)},Text,,0,0,0,,{\\an8\\pos(${Math.round(o.width / 2)},${y})\\fn${fontFamily(s.onScreenText)}\\fs${fs(fontSize)}}${lines.map(escapeAss).join('\\N')}`,
    );
  }
  if (s.lowerThird?.title) {
    const end = r2(Math.max(1, Math.min(4, d - 0.2)));
    const title = fitText(s.lowerThird.title, 52, 1080 * 0.88, 1);
    const sub = s.lowerThird.subtitle ? fitText(s.lowerThird.subtitle, 34, 1080 * 0.88, 1) : null;
    const top = Math.round(o.height * 0.155);
    const pad = px(18);
    const x = Math.round(o.width * 0.06);
    const line = (text: string, size: number, color: string, y: number) =>
      `Dialogue: 1,${assTime(0.3)},${assTime(end)},Lower,,0,0,0,,{\\an7\\pos(${x},${y})\\fad(500,500)\\fn${fontFamily(text)}\\fs${fs(size)}\\c${assColor(color).replace(/^&H../, '&H')}&}${escapeAss(text)}`;
    events.push(line(title.lines[0]!, title.fontSize, lt.titleColor, top + pad));
    if (sub) events.push(line(sub.lines[0]!, sub.fontSize, lt.subtitleColor, top + pad + px(title.fontSize * 1.2)));
  }
  const box = t.box;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${o.width}`,
    `PlayResY: ${o.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    ASS_STYLE_FORMAT,
    `Style: Text,Noto Sans,${fs(t.fontSize)},${assColor(t.color)},${assColor(t.color)},${assColor(t.borderColor)},${assColor(t.borderColor)},-1,0,0,0,100,100,0,0,${box ? 3 : 1},${box ? px(20) : px(5)},0,8,0,0,0,1`,
    `Style: Lower,Noto Sans,${fs(52)},${assColor(lt.titleColor)},${assColor(lt.titleColor)},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    '',
    '[Events]',
    ASS_EVENT_FORMAT,
    ...events,
    '',
  ].join('\n');
}

/** An optional mark in a bottom corner for the whole video: the owner's text (e.g. a channel name) or logo. */
export interface Watermark {
  text?: string | null;
  /** Local path of the owner's logo image (PNG/JPEG/WebP). Takes the place of the text when given. */
  logoPath?: string | null;
  corner: 'bottom-right' | 'bottom-left';
}

/** Gap from the frame edge, as a share of the width; low enough to stay below the captions. */
const MARK_MARGIN = 0.04;

/** The text watermark as ASS: small, semi-transparent white with a soft outline, for the whole video. */
export function watermarkAss(text: string, corner: Watermark['corner'], o: OutputSettings): string {
  const k = textScale(o);
  const margin = Math.round(o.width * MARK_MARGIN);
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 40);
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${o.width}`,
    `PlayResY: ${o.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    ASS_STYLE_FORMAT,
    // 30 % transparent text (&H4D alpha), thin dark outline so it reads on light and dark pictures.
    `Style: Mark,Noto Sans,${Math.round(34 * ASS_EM * k)},&H4DFFFFFF,&H4DFFFFFF,&H80000000,&H00000000,-1,0,0,0,100,100,0,0,1,${Math.max(1, Math.round(2 * k))},0,${corner === 'bottom-left' ? 1 : 3},${margin},${margin},${margin},1`,
    '',
    '[Events]',
    ASS_EVENT_FORMAT,
    // Ends far past any video: libass simply shows it until the last frame.
    `Dialogue: 0,${assTime(0)},9:59:59.00,Mark,,0,0,0,,{\\fn${fontFamily(clean)}}${escapeAss(clean)}`,
    '',
  ].join('\n');
}

/**
 * The last pass over the joined scenes: burned-in captions and/or the watermark (text through
 * libass, a logo as a scaled, 70 % opaque overlay). Audio is copied untouched.
 */
export function finishArgs(
  joined: string,
  out: string,
  o: OutputSettings,
  parts: { captionsAss?: string | null; markAss?: string | null; logoPath?: string | null; corner?: Watermark['corner'] },
): string[] {
  const text = [parts.captionsAss && `ass=${parts.captionsAss}:shaping=complex`, parts.markAss && `ass=${parts.markAss}:shaping=complex`]
    .filter(Boolean)
    .join(',');
  const enc = ['-c:a', 'copy', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', out];
  if (!parts.logoPath) return ['-y', '-i', joined, '-vf', text || 'null', ...enc];
  const margin = Math.round(o.width * MARK_MARGIN);
  const logoW = Math.round(o.width * 0.16);
  const x = parts.corner === 'bottom-left' ? `${margin}` : `W-w-${margin}`;
  const graph = [
    `[1:v]scale=${logoW}:-1,format=rgba,colorchannelmixer=aa=0.7[logo]`,
    `[0:v]${text || 'null'}[base]`,
    `[base][logo]overlay=${x}:H-h-${margin}:format=auto,format=yuv420p[v]`,
  ].join(';');
  return ['-y', '-i', joined, '-i', parts.logoPath, '-filter_complex', graph, '-map', '[v]', '-map', '0:a?', ...enc];
}

/** Burned-in captions as ASS with the template's caption style (same look as the old subtitles filter). */
export function captionsAss(vtt: string, template: Template): string {
  const c = template.captions;
  const toSec = (ts: string) => {
    const [h, m, rest] = ts.trim().split(':');
    return Number(h) * 3600 + Number(m) * 60 + Number(rest);
  };
  const events = vtt
    .split(/\n\s*\n/)
    .map((block) => block.split('\n'))
    .map((lines) => {
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) return null;
      const [a, b] = lines[i]!.split('-->');
      const text = lines
        .slice(i + 1)
        .join(' ')
        .trim();
      return text ? `Dialogue: 0,${assTime(toSec(a!))},${assTime(toSec(b!))},Caption,,0,0,0,,{\\fn${fontFamily(text)}}${escapeAss(text)}` : null;
    })
    .filter((x): x is string => !!x);
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 384',
    'PlayResY: 288',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    ASS_STYLE_FORMAT,
    `Style: Caption,Noto Sans,${c.fontSize},${c.primary},${c.primary},${c.outline},${c.outline},0,0,0,0,100,100,0,0,${c.borderStyle},2,0,2,10,10,${c.marginV},1`,
    '',
    '[Events]',
    ASS_EVENT_FORMAT,
    ...events,
    '',
  ].join('\n');
}

/**
 * Wraps on-screen text into at most `maxLines` lines and shrinks the font until the longest
 * line fits `maxWidth` (all in 1080-wide design pixels). Width is estimated at 0.55 em per
 * character, which is safe for Noto Sans; drawtext cannot measure before rendering.
 */
export function fitText(text: string, baseSize: number, maxWidth: number, maxLines = 2): { lines: string[]; fontSize: number } {
  const clean = text.replace(/\s+/g, ' ').trim();
  const width = (line: string, size: number) => line.length * size * 0.55;
  let lines = [clean];
  if (maxLines > 1 && width(clean, baseSize) > maxWidth) {
    const target = Math.ceil(clean.length / maxLines) + 4;
    lines = chunkCaption(clean, target).slice(0, maxLines);
    const used = lines.join(' ').length;
    if (used < clean.length) lines[lines.length - 1] = `${lines[lines.length - 1]} ${clean.slice(used).trim()}`.trim();
  }
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const fontSize = Math.max(28, Math.min(baseSize, Math.floor(maxWidth / (longest * 0.55))));
  return { lines, fontSize };
}

/**
 * Builds FFmpeg args for one scene. Text sits inside the 9:16 safe area
 * (top 15% / bottom 20% are kept clear for platform UI).
 */
export function ffmpegSceneArgs(
  s: SceneRenderInput,
  out: string,
  o: OutputSettings = DEFAULT_OUTPUT,
  fontFile?: string,
  template: Template = getTemplate(null),
  edges: SceneEdges = { fadeIn: 0, fadeOut: 0 },
  /** The scene's text as an ASS file (sceneTextAss), for text in complex scripts; replaces drawtext. */
  textAssPath?: string,
) {
  const d = s.durationSec;
  const inputs: string[] = [];
  let v: string;
  if (s.videoPath) {
    inputs.push('-stream_loop', '-1', '-i', s.videoPath);
    v = `[0:v]scale=${o.width}:${o.height}:force_original_aspect_ratio=increase,crop=${o.width}:${o.height},fps=${o.fps},trim=duration=${d},setpts=PTS-STARTPTS`;
  } else if (s.imagePath) {
    inputs.push('-loop', '1', '-i', s.imagePath);
    const frames = Math.round(d * o.fps);
    const move = motionFilter(s.motion ?? photoMotion(s.order), frames, o);
    v = `[0:v]scale=${o.width * 2}:${o.height * 2}:force_original_aspect_ratio=increase,crop=${o.width * 2}:${o.height * 2},${move}`;
  } else {
    // Template motion: base colour with an accent band sliding across once per scene.
    const bg = template.background;
    const bandH = Math.round(o.height * 0.22);
    inputs.push('-f', 'lavfi', '-i', `color=c=${bg.base}:s=${o.width}x${o.height}:r=${o.fps}:d=${d}`);
    v =
      `color=c=${bg.band}@${bg.bandOpacity}:s=${o.width}x${bandH}:r=${o.fps}:d=${d},format=rgba[band];` +
      `[0:v][band]overlay=x='-w+(W+w)*t/${d}':y=H*0.3:shortest=1`;
  }
  // Sizes are designed for a 1080 px short side and scale with the output (a 16:9 frame keeps 9:16 text sizes).
  const k = textScale(o);
  const px = (n: number) => Math.max(1, Math.round(n * k));
  if (s.onScreenText && !textAssPath) {
    const t = template.text;
    const { lines, fontSize } = fitText(s.onScreenText, t.fontSize, 1080 * 0.86, HEADLINE_LINES);
    const box = t.box ? `:box=1:boxcolor=${t.borderColor}:boxborderw=${px(20)}` : '';
    const lineH = fontSize * 1.25;
    lines.forEach((line, i) => {
      // Upper third of the safe area: clear of the title strip above and the captions below.
      const y = `h*${HEADLINE_TOP}+${px(i * lineH)}`;
      v += `,drawtext=${fontFor(line, fontFile)}expansion=none:text='${escapeDrawtext(line)}':fontcolor=${t.color}:fontsize=${px(fontSize)}:borderw=${t.box ? 0 : px(5)}:bordercolor=${t.borderColor}${box}:x=(w-text_w)/2:y=${y}`;
    });
  }
  if (s.lowerThird?.title) {
    const lt = template.lowerThird;
    const end = r2(Math.max(1, Math.min(4, d - 0.2)));
    const on = `enable='between(t,0.3,${end})'`;
    const alpha = `alpha='if(lt(t,0.3),0,if(lt(t,0.8),(t-0.3)/0.5,if(lt(t,${r2(end - 0.5)}),1,max(0,(${end}-t)/0.5))))'`;
    const title = fitText(s.lowerThird.title, 52, 1080 * 0.88, 1);
    const sub = s.lowerThird.subtitle ? fitText(s.lowerThird.subtitle, 34, 1080 * 0.88, 1) : null;
    const top = Math.round(o.height * 0.155);
    const pad = px(18);
    const titleH = px(title.fontSize * 1.2);
    const subH = sub ? px(sub.fontSize * 1.3) : 0;
    v += `,drawbox=x=0:y=${top}:w=iw:h=${pad * 2 + titleH + subH}:color=${lt.boxColor}:t=fill:${on}`;
    if (!textAssPath)
      v += `,drawtext=${fontFor(title.lines[0]!, fontFile)}expansion=none:text='${escapeDrawtext(title.lines[0]!)}':fontcolor=${lt.titleColor}:fontsize=${px(title.fontSize)}:x=w*0.06:y=${top + pad}:${alpha}:${on}`;
    if (sub && !textAssPath)
      v += `,drawtext=${fontFor(sub.lines[0]!, fontFile)}expansion=none:text='${escapeDrawtext(sub.lines[0]!)}':fontcolor=${lt.subtitleColor}:fontsize=${px(sub.fontSize)}:x=w*0.06:y=${top + pad + titleH}:${alpha}:${on}`;
  }
  if (textAssPath) v += `,ass=${textAssPath}:shaping=complex`;
  if (edges.fadeIn > 0) v += `,fade=t=in:st=0:d=${r2(edges.fadeIn)}`;
  if (edges.fadeOut > 0) v += `,fade=t=out:st=${r2(d - edges.fadeOut)}:d=${r2(edges.fadeOut)}`;
  v += ',format=yuv420p[v]';
  if (s.audioPath) inputs.push('-i', s.audioPath);
  else inputs.push('-f', 'lavfi', '-t', String(d), '-i', 'anullsrc=r=44100:cl=stereo');
  let a = `[1:a]apad,atrim=duration=${d},asetpts=PTS-STARTPTS`;
  // Short audio ramps avoid clicks at the cut; they follow the video fades when there are any.
  a += `,afade=t=in:st=0:d=${r2(Math.max(0.02, edges.fadeIn))}`;
  a += `,afade=t=out:st=${r2(d - Math.max(0.02, edges.fadeOut))}:d=${r2(Math.max(0.02, edges.fadeOut))}`;
  a += '[a]';
  return [
    '-y',
    ...inputs,
    '-filter_complex',
    `${v};${a}`,
    '-map',
    '[v]',
    '-map',
    '[a]',
    '-t',
    String(d),
    '-r',
    String(o.fps),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '44100',
    out,
  ];
}

/**
 * Edge fades for each scene (sorted by order). A "fade" transition dips the outgoing scene
 * out and the incoming one in, half the template's fade time each side. The very first frame
 * is never faded: platforms and thumbnails often use it.
 */
export function sceneEdges(scenes: Pick<SceneRenderInput, 'transition' | 'durationSec'>[], template: Template): SceneEdges[] {
  const edges = scenes.map(() => ({ fadeIn: 0, fadeOut: 0 }));
  if (template.transition.seconds <= 0) return edges;
  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    if (normalizeTransition(scenes[i]!.transition, template) !== 'fade') continue;
    // Never more than a third of a scene, so short scenes stay readable.
    const half = (j: number) => r2(Math.min(template.transition.seconds, scenes[j]!.durationSec / 3));
    edges[i]!.fadeOut = half(i);
    if (!isLast) edges[i + 1]!.fadeIn = half(i + 1);
  }
  return edges;
}

export async function renderScenes(
  scenes: SceneRenderInput[],
  workDir: string,
  opts: {
    ffmpeg?: string;
    output?: OutputSettings;
    /** One font file for all text; empty = the Noto family for each line's script (see fontFor). */
    fontFile?: string;
    subtitlesPath?: string;
    template?: string | null;
    watermark?: Watermark | null;
    /** Background music mixed under the narration (generated in a mood, or the owner's own file). */
    music?: MusicInput | null;
    onScene?: (i: number) => Promise<void>;
  } = {},
) {
  const ffmpeg = opts.ffmpeg ?? 'ffmpeg';
  const template = getTemplate(opts.template);
  const fs = await import('node:fs/promises');
  const files: string[] = [];
  const ordered = [...scenes].sort((a, b) => a.order - b.order);
  const edges = sceneEdges(ordered, template);
  for (const [i, s] of ordered.entries()) {
    await opts.onScene?.(i);
    const base = `${workDir}/scene-${String(s.order).padStart(3, '0')}`;
    const f = `${base}.mp4`;
    let textAss: string | undefined;
    // Scene text goes through libass: it draws the headline bold and shapes every script the same way.
    // drawtext (which cannot pick a bold face) is only the fallback for a FONT_FILE override.
    const text = [s.onScreenText, s.lowerThird?.title, s.lowerThird?.subtitle].filter(Boolean).join(' ');
    if (text && (!opts.fontFile || needsShaping(text))) {
      textAss = `${base}.ass`;
      await fs.writeFile(textAss, sceneTextAss(s, opts.output ?? DEFAULT_OUTPUT, template));
    }
    await run(ffmpeg, ffmpegSceneArgs(s, f, opts.output, opts.fontFile, template, edges[i], textAss), { maxBuffer: 16 * 1024 * 1024 });
    files.push(f);
  }
  const list = `${workDir}/list.txt`;
  await fs.writeFile(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const joined = `${workDir}/joined.mp4`;
  await run(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);
  const mark = opts.watermark;
  const logoPath = mark?.logoPath || null;
  const markText = !logoPath && mark?.text?.trim() ? mark.text.trim() : null;
  const withMusic = async (video: string) => {
    if (!opts.music) return video;
    const mixed = `${workDir}/output-music.mp4`;
    const total = ordered.reduce((n, x) => n + x.durationSec, 0);
    await run(ffmpeg, musicMixArgs(video, mixed, opts.music, total));
    return mixed;
  };
  if (!opts.subtitlesPath && !logoPath && !markText) return withMusic(joined);
  const output = opts.output ?? DEFAULT_OUTPUT;
  // Captions go through libass with HarfBuzz shaping so every script (Devanagari, Arabic…) joins correctly.
  let captions: string | null = null;
  if (opts.subtitlesPath) {
    captions = `${workDir}/captions.ass`;
    await fs.writeFile(captions, captionsAss(await fs.readFile(opts.subtitlesPath, 'utf8'), template));
  }
  let markAss: string | null = null;
  if (markText) {
    markAss = `${workDir}/watermark.ass`;
    await fs.writeFile(markAss, watermarkAss(markText, mark!.corner, output));
  }
  const out = `${workDir}/output.mp4`;
  await run(ffmpeg, finishArgs(joined, out, output, { captionsAss: captions, markAss, logoPath, corner: mark?.corner }));
  return withMusic(out);
}

/** Subtitle timing check: cues must be ordered, non-overlapping and within the video. */
export function validateVtt(vtt: string, durationSec: number): ValidationIssue[] {
  const toSec = (t: string) => t.split(':').reduce((a, x) => a * 60 + Number(x), 0);
  const cues = [...vtt.matchAll(/(\d{2}:\d{2}:\d{2}\.\d{3}) --> (\d{2}:\d{2}:\d{2}\.\d{3})/g)].map((m) => [toSec(m[1]!), toSec(m[2]!)] as const);
  const issues: ValidationIssue[] = [];
  let prev = 0;
  for (const [i, [a, b]] of cues.entries()) {
    if (b <= a) issues.push({ check: 'subtitles', message: `Cue ${i + 1} has non-positive duration` });
    if (a < prev - 0.001) issues.push({ check: 'subtitles', message: `Cue ${i + 1} overlaps the previous cue` });
    if (b > durationSec + 0.5) issues.push({ check: 'subtitles', message: `Cue ${i + 1} ends after the video` });
    prev = b;
  }
  return issues;
}
export * from './thumbnail';
export * from './music';
