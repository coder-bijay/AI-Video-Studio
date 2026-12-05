import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DEFAULT_OUTPUT, type OutputSettings, type ScriptScene } from '@avs/shared-types';
import { captionStyle, getTemplate, normalizeTransition, type Template } from './templates';

export * from './templates';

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
 * fits ~2 short lines), timed in proportion to their length inside the scene, so cues never
 * cross a scene boundary.
 */
export function buildVtt(scenes: Pick<ScriptScene, 'durationSec' | 'narration'>[], opts: { maxChars?: number } = {}): string {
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
    parts.forEach((p, i) => {
      const end = i === parts.length - 1 ? t + s.durationSec : at + (s.durationSec * p.length) / total;
      cues.push(`${++n}\n${fmt(at)} --> ${fmt(end)}\n${p}`);
      at = end;
    });
    t += s.durationSec;
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

export interface SceneRenderInput {
  order: number;
  durationSec: number;
  onScreenText?: string | null;
  /** Narration audio for the scene; silence is used when absent. */
  audioPath?: string | null;
  /** Still image (AI or uploaded) — animated with a slow pan/zoom. */
  imagePath?: string | null;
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
export function escapeDrawtext(t: string) {
  return t
    .replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\uFE0F|\u200D/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .replace(/\\/g, '/')
    .replace(/'/g, '\u2019')
    .replace(/:/g, '\\:')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 80);
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * drawtext takes one font file and has no glyph fallback, and no single bundled Noto file
 * covers both scripts (Noto Sans has no Devanagari, Noto Sans Devanagari has no Latin
 * letters). So each line picks the file for its script. Captions are drawn by libass, which
 * falls back through fontconfig on its own.
 */
export interface FontSet {
  latin?: string;
  devanagari?: string;
}

const DEVANAGARI = /\p{Script=Devanagari}/u;

export function fontFor(text: string, fonts: FontSet | string | undefined): string | undefined {
  if (typeof fonts === 'string' || fonts === undefined) return fonts;
  return DEVANAGARI.test(text) ? (fonts.devanagari ?? fonts.latin) : (fonts.latin ?? fonts.devanagari);
}

const fontOpt = (text: string, fonts: FontSet | string | undefined) => {
  const f = fontFor(text, fonts);
  return f ? `fontfile='${f}':` : '';
};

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
  fonts?: FontSet | string,
  template: Template = getTemplate(null),
  edges: SceneEdges = { fadeIn: 0, fadeOut: 0 },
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
    v = `[0:v]scale=${o.width * 2}:${o.height * 2}:force_original_aspect_ratio=increase,crop=${o.width * 2}:${o.height * 2},zoompan=z='min(zoom+0.0008,1.15)':d=${frames}:s=${o.width}x${o.height}:fps=${o.fps}`;
  } else {
    // Template motion: base colour with an accent band sliding across once per scene.
    const bg = template.background;
    const bandH = Math.round(o.height * 0.22);
    inputs.push('-f', 'lavfi', '-i', `color=c=${bg.base}:s=${o.width}x${o.height}:r=${o.fps}:d=${d}`);
    v =
      `color=c=${bg.band}@${bg.bandOpacity}:s=${o.width}x${bandH}:r=${o.fps}:d=${d},format=rgba[band];` +
      `[0:v][band]overlay=x='-w+(W+w)*t/${d}':y=H*0.3:shortest=1`;
  }
  // Sizes are designed for 1080 px wide and scale with the output.
  const k = o.width / 1080;
  const px = (n: number) => Math.max(1, Math.round(n * k));
  if (s.onScreenText) {
    const t = template.text;
    const { lines, fontSize } = fitText(s.onScreenText, t.fontSize, 1080 * 0.86);
    const box = t.box ? `:box=1:boxcolor=${t.borderColor}:boxborderw=${px(24)}` : '';
    const lineH = fontSize * 1.25;
    lines.forEach((line, i) => {
      // Upper middle of the safe area: clear of the title strip above and the captions below.
      const y = `h*0.42+${px(i * lineH)}`;
      v += `,drawtext=${fontOpt(line, fonts)}expansion=none:text='${escapeDrawtext(line)}':fontcolor=${t.color}:fontsize=${px(fontSize)}:borderw=${px(4)}:bordercolor=${t.borderColor}${box}:x=(w-text_w)/2:y=${y}`;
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
    v += `,drawtext=${fontOpt(title.lines[0]!, fonts)}expansion=none:text='${escapeDrawtext(title.lines[0]!)}':fontcolor=${lt.titleColor}:fontsize=${px(title.fontSize)}:x=w*0.06:y=${top + pad}:${alpha}:${on}`;
    if (sub)
      v += `,drawtext=${fontOpt(sub.lines[0]!, fonts)}expansion=none:text='${escapeDrawtext(sub.lines[0]!)}':fontcolor=${lt.subtitleColor}:fontsize=${px(sub.fontSize)}:x=w*0.06:y=${top + pad + titleH}:${alpha}:${on}`;
  }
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
    /** A single font file, or one per script (see FontSet). */
    fonts?: FontSet | string;
    subtitlesPath?: string;
    template?: string | null;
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
    const f = `${workDir}/scene-${String(s.order).padStart(3, '0')}.mp4`;
    await run(ffmpeg, ffmpegSceneArgs(s, f, opts.output, opts.fonts, template, edges[i]), { maxBuffer: 16 * 1024 * 1024 });
    files.push(f);
  }
  const list = `${workDir}/list.txt`;
  await fs.writeFile(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  const joined = `${workDir}/joined.mp4`;
  await run(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);
  if (!opts.subtitlesPath) return joined;
  const out = `${workDir}/output.mp4`;
  await run(ffmpeg, [
    '-y',
    '-i',
    joined,
    '-vf',
    `subtitles=${opts.subtitlesPath}:force_style='${captionStyle(template)}'`,
    '-c:a',
    'copy',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    out,
  ]);
  return out;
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
