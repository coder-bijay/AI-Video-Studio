import { spawn } from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
  bin?: string;
}

export class FfmpegError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'FfmpegError';
  }
}

/** Run ffmpeg/ffprobe without a shell (arguments are never interpolated into a command line). */
export function run(args: string[], opts: RunOptions = {}): Promise<string> {
  // Blank values (copied from .env.example) mean "use the binary on PATH".
  const bin = opts.bin || process.env.FFMPEG_PATH || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-8000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 15 * 60 * 1000);
    const onAbort = () => child.kill('SIGKILL');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new FfmpegError(`${bin} could not start: ${e.message}`, ''));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve(out);
      else reject(new FfmpegError(`${bin} exited with code ${String(code)}`, err));
    });
  });
}

export const ffmpeg = (args: string[], opts: RunOptions = {}) =>
  run(['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], opts);

const ffprobeBin = () =>
  process.env.FFPROBE_PATH ||
  (process.env.FFMPEG_PATH ? process.env.FFMPEG_PATH.replace(/ffmpeg$/, 'ffprobe') : 'ffprobe');

export interface ProbeStream {
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  avg_frame_rate?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
}

export interface Probe {
  format: { format_name: string; duration: string; size: string };
  streams: ProbeStream[];
}

export async function probe(file: string, opts: RunOptions = {}): Promise<Probe> {
  const out = await run(
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { ...opts, bin: ffprobeBin() },
  );
  return JSON.parse(out) as Probe;
}
