import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DEFAULT_OUTPUT, type OutputSettings, type ScriptScene } from '@avs/shared-types';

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

/** Build WebVTT subtitles from scene timing. */
export function buildVtt(scenes: Pick<ScriptScene, 'durationSec' | 'narration'>[]): string {
  const fmt = (s: number) => {
    const ms = Math.round(s * 1000);
    const h = Math.floor(ms / 3_600_000),
      m = Math.floor((ms % 3_600_000) / 60_000),
      sec = Math.floor((ms % 60_000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  let t = 0;
  const cues = scenes.map((s, i) => {
    const cue = `${i + 1}\n${fmt(t)} --> ${fmt(t + s.durationSec)}\n${s.narration}`;
    t += s.durationSec;
    return cue;
  });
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
}

/** Escape text for FFmpeg drawtext. */
export function escapeDrawtext(t: string) {
  return t.replace(/\\/g, '\\\\').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/%/g, '\\%').slice(0, 80);
}

/**
 * Builds FFmpeg args for one scene. Text sits inside the 9:16 safe area
 * (top 15% / bottom 20% are kept clear for platform UI).
 */
export function ffmpegSceneArgs(s: SceneRenderInput, out: string, o: OutputSettings = DEFAULT_OUTPUT, fontFile?: string) {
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
    inputs.push('-f', 'lavfi', '-i', `color=c=0x111827:s=${o.width}x${o.height}:r=${o.fps}:d=${d}`);
    v = '[0:v]null';
  }
  if (s.onScreenText) {
    const font = fontFile ? `fontfile='${fontFile}':` : '';
    v += `,drawtext=${font}text='${escapeDrawtext(s.onScreenText)}':fontcolor=white:fontsize=64:borderw=4:bordercolor=black@0.6:x=(w-text_w)/2:y=h*0.62`;
  }
  v += ',format=yuv420p[v]';
  if (s.audioPath) inputs.push('-i', s.audioPath);
  else inputs.push('-f', 'lavfi', '-t', String(d), '-i', 'anullsrc=r=44100:cl=stereo');
  const a = `[1:a]apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a]`;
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

export async function renderScenes(
  scenes: SceneRenderInput[],
  workDir: string,
  opts: { ffmpeg?: string; output?: OutputSettings; fontFile?: string; subtitlesPath?: string; onScene?: (i: number) => Promise<void> } = {},
) {
  const ffmpeg = opts.ffmpeg ?? 'ffmpeg';
  const fs = await import('node:fs/promises');
  const files: string[] = [];
  for (const [i, s] of [...scenes].sort((a, b) => a.order - b.order).entries()) {
    await opts.onScene?.(i);
    const f = `${workDir}/scene-${String(s.order).padStart(3, '0')}.mp4`;
    await run(ffmpeg, ffmpegSceneArgs(s, f, opts.output, opts.fontFile), { maxBuffer: 16 * 1024 * 1024 });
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
    `subtitles=${opts.subtitlesPath}:force_style='Alignment=2,MarginV=320,FontSize=14'`,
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
