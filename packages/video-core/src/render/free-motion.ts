import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MotionAdapter } from '../media/types.js';
import { ffmpeg } from './ffmpeg.js';
import { motionFor, type MotionPreset } from './motion.js';

const W = 720;
const H = 1280;
const FPS = 24;

/**
 * The "living picture" filter: the scene's camera move (from its motion prompt), plus a slow
 * handheld float, a gentle breathing zoom, a slight sway and a soft light shimmer, so a still
 * feels alive rather than just panned. Deterministic: the same still and prompt give the same clip.
 */
export function livingStillFilter(preset: MotionPreset, frames: number): string {
  const t = `(on/${String(Math.max(1, frames - 1))})`;
  // Breathing: a slow 1.5% in-and-out on top of the camera move.
  const breathe = `0.015*sin(2*PI*on/${String(FPS * 4)})`;
  const z = {
    'zoom-in': `1.08+0.12*${t}+${breathe}`,
    'zoom-out': `1.2-0.12*${t}+${breathe}`,
    'pan-right': `1.15+${breathe}`,
    'pan-left': `1.15+${breathe}`,
    still: `1.08+${breathe}`,
  }[preset];
  // Handheld float: two slow, unrelated waves per axis.
  const floatX = `sin(on/31)*10+sin(on/13)*3`;
  const floatY = `cos(on/37)*8+sin(on/17)*3`;
  const x =
    preset === 'pan-right'
      ? `(iw-iw/zoom)*(0.1+0.8*${t})+${floatX}`
      : preset === 'pan-left'
        ? `(iw-iw/zoom)*(0.9-0.8*${t})+${floatX}`
        : `(iw-iw/zoom)/2+${floatX}`;
  const y = `(ih-ih/zoom)/2+${floatY}`;
  return [
    // Cover a frame 1.5× the output so the moves never show an edge.
    `scale=${String(W * 1.5)}:${String(H * 1.5)}:force_original_aspect_ratio=increase`,
    `crop=${String(W * 1.5)}:${String(H * 1.5)}`,
    'setsar=1',
    `zoompan=z='${z}':x='${x}':y='${y}':d=${String(frames)}:s=${String(W)}x${String(H)}:fps=${String(FPS)}`,
    // Sway: under half a degree, so it reads as a breeze, not a tilt.
    `rotate='0.007*sin(2*PI*t/5)':fillcolor=black`,
    // Crop the rotation's corners away and return to size.
    `crop=${String(W - 24)}:${String(H - 40)}`,
    `scale=${String(W)}:${String(H)}`,
    // Light shimmer: brightness and warmth drift very slightly.
    `eq=brightness='0.02*sin(2*PI*t/3.5)':saturation='1.04+0.04*sin(2*PI*t/6)':eval=frame`,
    'format=yuv420p',
  ].join(',');
}

/**
 * Free animation without any provider: each scene's original still becomes a short "living
 * picture" clip, made on the worker with FFmpeg. Costs nothing and needs no key. It moves the
 * camera and the light; it does not make characters move like an AI video model would.
 */
export class FreeMotionAdapter implements MotionAdapter {
  readonly provider = 'free';
  readonly model = 'living-still-1';

  async animate(
    input: { image: Uint8Array; mimeType: string; prompt: string; durationSec: number },
    signal?: AbortSignal,
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'uvs-free-motion-'));
    try {
      const src = join(dir, `${randomUUID()}.img`);
      const out = join(dir, 'clip.mp4');
      await writeFile(src, input.image);
      const d = Math.min(15, Math.max(2, Math.ceil(input.durationSec)));
      const frames = d * FPS;
      await ffmpeg(
        [
          '-i',
          src,
          '-vf',
          livingStillFilter(motionFor(input.prompt), frames),
          '-frames:v',
          String(frames),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-an',
          out,
        ],
        { signal },
      );
      return {
        video: new Uint8Array(await readFile(out)),
        mimeType: 'video/mp4',
        extension: 'mp4',
        durationSec: d,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
