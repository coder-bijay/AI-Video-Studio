import { ffmpeg, type Probe, probe, type RunOptions } from './ffmpeg.js';
import { kenBurnsFilter, type MotionPreset } from './motion.js';
import { shadeFilter, type ShadeKind } from './sound.js';
import { type Timeline, XFADE } from './timeline.js';

export interface OutputSettings {
  width: number;
  height: number;
  fps: number;
}

const s = (n: number) => String(n);
const sec = (n: number) => n.toFixed(3);

/**
 * One scene, silent, exactly `duration` long at the output size: a Ken Burns move over a still
 * (template motion) or a clip trimmed/looped to fit (AI animation or supplied footage).
 */
export async function renderSceneClip(
  /** `start`: seconds into a video where the scene begins. */
  input: { kind: 'image' | 'video'; path: string; start?: number },
  duration: number,
  motion: MotionPreset,
  out: string,
  o: OutputSettings,
  opts: RunOptions = {},
  shade: ShadeKind | null = null,
): Promise<void> {
  const frames = Math.round(duration * o.fps);
  const grade = shadeFilter(shade);
  // Photos (JPEG) are full range ("yuvj420p"): convert to the standard limited range every
  // player and platform expects, or the output fails the pixel-format check (QA: uploaded photo).
  const graded = (vf: string) =>
    `${grade ? `${vf},${grade}` : vf},scale=out_range=tv,format=yuv420p`;
  const encode = [
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-color_range',
    'tv',
    '-an',
  ];
  if (input.kind === 'image') {
    await ffmpeg(
      [
        '-i',
        input.path,
        '-vf',
        graded(kenBurnsFilter(motion, o.width, o.height, o.fps, frames)),
        '-frames:v',
        s(frames),
        ...encode,
        out,
      ],
      opts,
    );
    return;
  }
  await ffmpeg(
    [
      ...(input.start ? ['-ss', sec(input.start)] : []),
      '-stream_loop',
      '-1',
      '-i',
      input.path,
      '-vf',
      graded(
        `scale=${s(o.width)}:${s(o.height)}:force_original_aspect_ratio=increase,crop=${s(o.width)}:${s(o.height)},setsar=1,fps=${s(o.fps)},format=yuv420p`,
      ),
      '-frames:v',
      s(frames),
      ...encode,
      out,
    ],
    opts,
  );
}

export interface ComposeInput {
  /** File names relative to `cwd`, one per timeline scene. */
  clips: string[];
  timeline: Timeline;
  narration: { file: string; start: number }[];
  /** ASS file name relative to `cwd`; null renders no text. */
  ass: string | null;
  /** Background music, as long as the video; ducked under narration. */
  music?: { file: string; volume: number } | null;
  /** Sound effects placed at given times. */
  sfx?: { file: string; start: number }[];
  /** The owner's logo in a bottom corner for the whole video, under the captions. */
  logo?: { file: string; position: 'BOTTOM_LEFT' | 'BOTTOM_RIGHT' } | null;
  out: string;
  output: OutputSettings;
  cwd: string;
}

/** Join scenes with their transitions, burn in text, mix narration and encode H.264/AAC MP4. */
export async function composeVideo(c: ComposeInput, opts: RunOptions = {}): Promise<void> {
  const { timeline, output } = c;
  const args: string[] = [];
  for (const clip of c.clips) args.push('-i', clip);
  for (const n of c.narration) args.push('-i', n.file);
  args.push('-f', 'lavfi', '-t', sec(timeline.total), '-i', 'anullsrc=r=48000:cl=stereo');
  const sfx = c.sfx ?? [];
  const musicIn = c.music ? c.clips.length + c.narration.length + 1 : -1;
  if (c.music) args.push('-i', c.music.file);
  const sfxIn = c.clips.length + c.narration.length + 1 + (c.music ? 1 : 0);
  for (const e of sfx) args.push('-i', e.file);
  const logoIn = sfxIn + sfx.length;
  if (c.logo) args.push('-loop', '1', '-t', sec(timeline.total), '-i', c.logo.file);

  const f: string[] = [];
  // concat outputs the 1/1000000 timebase while clips carry their encoder's (1/15360), and xfade
  // refuses inputs whose timebases differ, so every clip is put on the same timebase first.
  c.clips.forEach((_, i) => f.push(`[${s(i)}:v]settb=AVTB[c${s(i)}]`));
  // Video: chain each scene onto the previous one, by cut (concat) or transition (xfade).
  let acc = '[c0]';
  let accDur = timeline.scenes[0]?.duration ?? 0;
  for (let i = 1; i < c.clips.length; i++) {
    const sc = timeline.scenes[i];
    if (!sc) break;
    const label = `[v${s(i)}]`;
    const xf = XFADE[sc.transitionIn.type];
    if (xf && sc.transitionIn.duration > 0) {
      f.push(
        `${acc}[c${s(i)}]xfade=transition=${xf}:duration=${sec(sc.transitionIn.duration)}:offset=${sec(accDur - sc.transitionIn.duration)}${label}`,
      );
      accDur += sc.duration - sc.transitionIn.duration;
    } else {
      f.push(`${acc}[c${s(i)}]concat=n=2:v=1:a=0${label}`);
      accDur += sc.duration;
    }
    acc = label;
  }
  if (c.logo) {
    // 14 % of the width (at most 18 % of the height), 70 % opaque, 4 % in from the corner.
    const w = Math.round(output.width * 0.14);
    const maxH = Math.round(output.height * 0.18);
    const m = Math.round(Math.min(output.width, output.height) * 0.04);
    const x = c.logo.position === 'BOTTOM_LEFT' ? s(m) : `W-w-${s(m)}`;
    f.push(
      `[${s(logoIn)}:v]scale=w=${s(w)}:h=${s(maxH)}:force_original_aspect_ratio=decrease,format=rgba,colorchannelmixer=aa=0.7[logo]`,
    );
    f.push(`${acc}[logo]overlay=x=${x}:y=H-h-${s(m)}:format=auto:eof_action=pass[vmark]`);
    acc = '[vmark]';
  }
  f.push(`${acc}${c.ass ? `ass=${c.ass},` : ''}fps=${s(output.fps)},format=yuv420p,setsar=1[vout]`);

  // Audio: each narration placed at its scene's start, mixed over silence that sets the length.
  const silence = c.clips.length + c.narration.length;
  const parts: string[] = [];
  c.narration.forEach((n, k) => {
    const ms = Math.round(n.start * 1000);
    f.push(
      `[${s(c.clips.length + k)}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${s(ms)}|${s(ms)}[a${s(k)}]`,
    );
    parts.push(`[a${s(k)}]`);
  });
  const voice = `[${s(silence)}:a]${parts.join('')}amix=inputs=${s(parts.length + 1)}:normalize=0:duration=first:dropout_transition=0,atrim=0:${sec(timeline.total)}`;
  if (!c.music && sfx.length === 0) {
    f.push(`${voice}[aout]`);
  } else {
    // Music sits under the voice: it dips while someone speaks and comes back in the gaps.
    const beds: string[] = [];
    if (c.music) {
      f.push(`${voice},asplit=2[voice][key]`);
      f.push(
        `[${s(musicIn)}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${c.music.volume.toFixed(3)}[bed]`,
      );
      f.push('[bed][key]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=450[music]');
      beds.push('[music]');
    } else {
      f.push(`${voice}[voice]`);
    }
    sfx.forEach((e, k) => {
      const ms = Math.round(e.start * 1000);
      f.push(
        `[${s(sfxIn + k)}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.6,adelay=${s(ms)}|${s(ms)}[x${s(k)}]`,
      );
      beds.push(`[x${s(k)}]`);
    });
    f.push(
      `[voice]${beds.join('')}amix=inputs=${s(beds.length + 1)}:normalize=0:duration=first:dropout_transition=0,alimiter=limit=0.95,atrim=0:${sec(timeline.total)}[aout]`,
    );
  }

  args.push(
    '-filter_complex',
    f.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-color_range',
    'tv',
    '-r',
    s(output.fps),
    '-g',
    s(output.fps * 2),
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ar',
    '48000',
    '-t',
    sec(timeline.total),
    '-movflags',
    '+faststart',
    c.out,
  );
  await ffmpeg(args, { ...opts, cwd: c.cwd });
}

export async function extractPoster(video: string, at: number, out: string, opts: RunOptions = {}) {
  await ffmpeg(['-ss', sec(at), '-i', video, '-frames:v', '1', '-q:v', '3', out], opts);
}

/** Decode every frame; any decoder error means the file is damaged. */
export async function decodeCheck(file: string, opts: RunOptions = {}): Promise<string | null> {
  try {
    await ffmpeg(['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'], opts);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'decode failed';
  }
}

export interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

export interface Expectations extends OutputSettings {
  durationSec: number;
  /** Cue end times, to check subtitle timing against the video. */
  cues: { start: number; end: number }[];
  margins: { side: number; top: number; bottom: number } | null;
}

const rate = (r = '0/1') => {
  const [a, b] = r.split('/').map(Number);
  return b ? (a ?? 0) / b : 0;
};

/** Technical checks on a rendered file (P09-WK-06, PRD §7 Validation). Pure, given the probe. */
export function validateOutput(
  p: Probe,
  e: Expectations,
  decodeError: string | null,
): { passed: boolean; checks: Check[] } {
  const v = p.streams.find((x) => x.codec_type === 'video');
  const a = p.streams.find((x) => x.codec_type === 'audio');
  const duration = Number(p.format.duration);
  const frame = 1 / e.fps;
  const tol = Math.max(0.1, 2 * frame);
  const checks: Check[] = [
    {
      name: 'container',
      passed: p.format.format_name.includes('mp4'),
      detail: p.format.format_name,
    },
    { name: 'video codec', passed: v?.codec_name === 'h264', detail: v?.codec_name ?? 'none' },
    {
      name: 'dimensions',
      passed: v?.width === e.width && v.height === e.height,
      detail: `${s(v?.width ?? 0)}×${s(v?.height ?? 0)} (expected ${s(e.width)}×${s(e.height)})`,
    },
    {
      name: 'frame rate',
      passed: Math.abs(rate(v?.avg_frame_rate) - e.fps) < 0.01,
      detail: `${rate(v?.avg_frame_rate).toFixed(2)} fps (expected ${s(e.fps)})`,
    },
    { name: 'pixel format', passed: v?.pix_fmt === 'yuv420p', detail: v?.pix_fmt ?? 'none' },
    {
      name: 'duration',
      passed: Math.abs(duration - e.durationSec) <= tol,
      detail: `${duration.toFixed(2)} s (planned ${e.durationSec.toFixed(2)} s)`,
    },
    { name: 'audio codec', passed: a?.codec_name === 'aac', detail: a?.codec_name ?? 'no audio' },
    {
      name: 'audio length',
      passed: !!a && Math.abs(Number(a.duration ?? duration) - duration) <= tol + 0.05,
      detail: `${Number(a?.duration ?? 0).toFixed(2)} s`,
    },
    { name: 'integrity', passed: decodeError === null, detail: decodeError ?? 'all frames decode' },
    {
      name: 'subtitle timing',
      passed: e.cues.every(
        (c, i) =>
          c.end > c.start &&
          c.end <= duration + tol &&
          (i === 0 || c.start >= (e.cues[i - 1]?.end ?? 0) - 0.001),
      ),
      detail: `${s(e.cues.length)} cues within the video, in order, without overlaps`,
    },
    {
      name: 'safe areas',
      passed:
        !e.margins ||
        (e.margins.side >= e.width * 0.05 &&
          e.margins.top >= e.height * 0.05 &&
          e.margins.bottom >= e.height * 0.15),
      detail: e.margins
        ? `text margins: sides ${s(e.margins.side)} px, top ${s(e.margins.top)} px, bottom ${s(e.margins.bottom)} px`
        : 'no burned-in text',
    },
  ];
  return { passed: checks.every((c) => c.passed), checks };
}

export { probe };
